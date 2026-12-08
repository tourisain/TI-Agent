import { useEffect, useState } from 'react';
import { Button } from '../../../components/ui/button';
import { errorTitle, showToast } from '../../../app/toasts';
import { errorText } from '../../../workspace/store';
import { t } from '../../../app/i18n';
import type { DevicePairingView, DeviceSummaryView } from '../../../../shared/capabilities';

const EMPTY_FORM = { host: '', port: '', code: '', name: '' };

/** 桥没起来（纯渲染层单测/异常启动）时给一句人话，别把 undefined 抛给用户。 */
function api() {
  const bridge = window.tiAgent;
  if (!bridge) throw new Error(t('devices.unavailable', '设备连接不可用'));
  return bridge.capability;
}

/**
 * 设备连接：本机指纹、配对窗口、作为被邀请方配对、撤销授权。
 *
 * 指纹要显示出来让人核对：配对码只证明「双方拿到同一个码」，
 * 指纹才是「我配对的就是这台机器」的最终依据。
 */
export function DevicesSection() {
  const [summary, setSummary] = useState<DeviceSummaryView | null>(null);
  const [pairing, setPairing] = useState<DevicePairingView | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    const next = await api()
      .deviceSummary()
      .catch(() => null);
    setSummary(next);
  };

  useEffect(() => {
    void refresh();
    return () => {
      // 离开页面就关掉窗口：配对码不该在没人看着的时候继续有效。
      void api()
        .stopDevicePairing()
        .catch(() => {});
    };
  }, []);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(error) });
    } finally {
      setBusy(false);
      void refresh();
    }
  };

  // 文案在组件里求值：模块加载时语言包还没从主进程取回来。
  const fields = [
    { key: 'host' as const, label: t('devices.fieldHost', '对方地址（IP 或主机名）') },
    { key: 'port' as const, label: t('devices.fieldPort', '端口') },
    { key: 'code' as const, label: t('devices.fieldCode', '6 位配对码') },
    { key: 'name' as const, label: t('devices.fieldName', '给这台设备起个名') },
  ];

  const startPairing = () => run(async () => setPairing(await api().startDevicePairing()));
  const stopPairing = () =>
    run(async () => {
      await api().stopDevicePairing();
      setPairing(null);
    });
  const pair = () =>
    run(async () => {
      const port = Number(form.port);
      if (!Number.isInteger(port)) throw new Error(t('devices.badPort', '端口要填数字'));
      await api().pairDevice({
        host: form.host,
        port,
        code: form.code,
        name: form.name,
      });
      setForm(EMPTY_FORM);
    });

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <h2 className="text-15 font-medium text-primary">{t('devices.title', '设备连接')}</h2>
        <p className="text-13 leading-6 text-secondary">
          {t(
            'devices.hint',
            '同一局域网内的两台电脑互相配对后即可互连。配对码只管配对这一次，之后每台设备只认对方的公钥指纹。',
          )}
        </p>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border border-border px-4 py-3">
          <span className="text-13 text-secondary">{t('devices.self', '本机指纹')}</span>
          <code className="font-mono text-13 text-primary">{summary?.fingerprint ?? '—'}</code>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-15 font-medium text-primary">
          {t('devices.hostTitle', '等待另一台设备配对')}
        </h2>
        {pairing ? (
          <div className="flex flex-col gap-2 rounded-lg border border-border px-4 py-3">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-13">
              <span className="text-secondary">{t('devices.codeLabel', '配对码')}</span>
              <code className="font-mono text-16 tracking-[0.3em] text-primary">
                {pairing.code}
              </code>
              <span className="text-secondary">{t('devices.portLabel', '端口')}</span>
              <code className="font-mono text-13 text-primary">{pairing.port}</code>
            </div>
            <p className="text-12 text-tertiary">
              {t(
                'devices.windowHint',
                '窗口 5 分钟内有效，最多 5 次尝试，配对成功即自动关闭。期间请核对对方屏幕上的本机指纹。',
              )}
            </p>
            <div>
              <Button variant="secondary" disabled={busy} onClick={() => void stopPairing()}>
                {t('devices.stop', '结束配对')}
              </Button>
            </div>
          </div>
        ) : (
          <div>
            <Button disabled={busy} onClick={() => void startPairing()}>
              {t('devices.start', '开始配对')}
            </Button>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-15 font-medium text-primary">
          {t('devices.joinTitle', '配对另一台设备')}
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {fields.map(({ key, label }) => (
            <label key={key} className="flex flex-col gap-1 text-13">
              <span className="text-secondary">{label}</span>
              <input
                className="rounded-md border border-border bg-transparent px-3 py-2 text-13 text-primary outline-none focus:border-accent"
                onChange={(event) => setForm((prev) => ({ ...prev, [key]: event.target.value }))}
                placeholder={label}
                value={form[key]}
              />
            </label>
          ))}
        </div>
        <div>
          <Button disabled={busy} onClick={() => void pair()}>
            {t('devices.pair', '连接并配对')}
          </Button>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-15 font-medium text-primary">{t('devices.listTitle', '已授权设备')}</h2>
        {(summary?.devices ?? []).length === 0 ? (
          <p className="text-13 text-tertiary">{t('devices.empty', '还没有配对任何设备')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {(summary?.devices ?? []).map((device) => (
              <li
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border px-4 py-3"
                key={device.id}
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-13 text-primary">{device.name}</span>
                  <code className="font-mono text-12 text-tertiary">{device.fingerprint}</code>
                </div>
                <Button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await api().removePairedDevice(device.id);
                    })
                  }
                  variant="secondary"
                >
                  {t('devices.revoke', '撤销')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
