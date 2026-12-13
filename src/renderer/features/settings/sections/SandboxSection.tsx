import { useCallback, useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { Button } from '../../../components/ui/button';
import { SegmentedControl } from '../../../components/ui/beautifului/atoms/SegmentedControl';
import { StatusPill } from '../../../components/ui/beautifului/atoms/StatusPill';
import { SettingRow } from '../SettingRow';
import { SettingsGroup } from '../SettingsGroup';
import { errorText } from '../../../workspace/store';
import { errorTitle, showToast } from '../../../app/toasts';
import { t } from '../../../app/i18n';
import {
  DEFAULT_SANDBOX_TIER,
  SANDBOX_TIERS,
  type AuditEvent,
  type KernelSandboxView,
  type KernelTier,
  type SandboxTier,
} from '../../../../shared/api';

const tierIds = SANDBOX_TIERS.map((tier) => tier.id);
const tierLabels = Object.fromEntries(SANDBOX_TIERS.map((tier) => [tier.id, tier.label])) as Record<
  SandboxTier,
  string
>;

const KERNEL_TIER_OPTIONS: readonly KernelTier[] = ['job-limits', 'appcontainer'];
/** 惰性求值：模块级常量在导入时定型，那时语言包还没从主进程加载。 */
const kernelTierLabels = (): Record<KernelTier, string> => ({
  'job-limits': t('auto.0ff1fd0d', '进程限额'),
  appcontainer: 'AppContainer',
});

/**
 * 通用 › 执行权限与执行审计。
 *
 * 权限档位是应用层规则，内核沙箱是操作系统强制的隔离：Windows 上命令以低完整性运行，
 * 内核禁止它写工作区之外的任何地方；macOS 上按 Seatbelt profile 限制写入。
 * 界面上把两者分开说，别让人以为应用层规则就是内核级隔离。
 */
export function SandboxSection() {
  const [tier, setTier] = useState<SandboxTier | null>(null);
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [keepAll, setKeepAll] = useState(false);
  const [kernel, setKernel] = useState<KernelSandboxView | null>(null);
  const [kernelTier, setKernelTier] = useState<KernelTier | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const api = window.tiAgent;
    if (!api) return;
    try {
      const [saved, list, capability, kernelSetting, keep] = await Promise.all([
        api.settings.getSandboxTier(),
        api.settings.listAudit(50),
        api.settings.getKernelSandbox(),
        api.settings.getKernelTier(),
        api.settings.getAuditKeepAll(),
      ]);
      setTier(saved);
      setKeepAll(keep);
      setEvents(list);
      setKernel(capability);
      setKernelTier(kernelSetting);
    } catch (cause) {
      showToast({
        variant: 'error',
        title: t('auto.e6e6614e', '读取执行权限失败'),
        description: errorText(cause),
      });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const changeTier = async (next: SandboxTier) => {
    const api = window.tiAgent;
    if (!api || busy || next === tier) return;
    setBusy(true);
    try {
      setTier(await api.settings.setSandboxTier(next));
      showToast({
        variant: 'success',
        title: t('auto.8367ea60', '权限档位已更新'),
        description: t('auto.b1a5f1cd', '新开的会话按新档位执行；已经开着的会话仍沿用旧档位。'),
      });
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  const changeKernelTier = async (next: KernelTier) => {
    const api = window.tiAgent;
    if (!api || busy || next === kernelTier) return;
    setBusy(true);
    try {
      setKernelTier(await api.settings.setKernelTier(next));
      showToast({
        variant: 'success',
        title: t('auto.20490583', '内核沙箱档位已更新'),
        description: t(
          'auto.a3583a7d',
          '新开的会话按新档位执行；系统不支持时会自动退回低完整性档。',
        ),
      });
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  const toggleKeepAll = async () => {
    const api = window.tiAgent;
    if (!api || busy) return;
    setBusy(true);
    try {
      const next = await api.settings.setAuditKeepAll(!keepAll);
      setKeepAll(next);
      showToast({
        variant: 'success',
        title: next
          ? t('auto.73b9f5dd', '将保留全部审计记录')
          : t('auto.f1c93353', '按天保留最近 7 天'),
        description: next
          ? t('auto.f921a009', '审计记录不再自动删除。')
          : t('auto.3f1e03ff', '其余记录已从磁盘删除。'),
      });
      void refresh();
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  const rollback = async (id: string) => {
    const api = window.tiAgent;
    if (!api || busy) return;
    setBusy(true);
    try {
      const result = await api.settings.rollbackAudit(id);
      showToast({
        variant: result.ok ? 'success' : 'error',
        title: result.ok ? t('auto.9d1ac300', '已回滚') : t('auto.3100489a', '无法回滚'),
        description: result.message,
      });
      if (result.ok) void refresh();
    } catch (cause) {
      showToast({
        variant: 'error',
        title: t('auto.c859b98a', '回滚失败'),
        description: errorText(cause),
      });
    } finally {
      setBusy(false);
    }
  };

  const current = SANDBOX_TIERS.find((item) => item.id === tier);
  const unrestricted = tier === 'unrestricted';

  return (
    <>
      <div className="grid gap-2">
        <SettingsGroup
          description={t(
            'auto.fbd34515',
            '命令与文件读写的管控强度。应用层规则给模型快速反馈，内核沙箱由操作系统兜底。',
          )}
          title={t('auto.a504543d', '执行权限')}
        >
          <SettingRow
            description={
              <>
                {current?.description ?? t('auto.86b6d0d6', '正在读取…')}
                {tier === 'unrestricted' && (
                  <span className="mt-1 block text-ink-3">
                    {t(
                      'settings.unrestrictedWarning',
                      '不受限档：AI 不再逐条询问，越界路径与出网都放行，破坏性命令也不拦，内核沙箱关闭。审计记录仍然保留，改错了还能回滚。',
                    )}
                  </span>
                )}
              </>
            }
            settingId="sandbox-tier"
            title={t('auto.99464153', '权限档位')}
          >
            <SegmentedControl
              labels={tierLabels}
              onChange={(next) => void changeTier(next)}
              options={tierIds}
              value={tier ?? DEFAULT_SANDBOX_TIER}
            />
          </SettingRow>
          <SettingRow
            description={
              kernel === null ? (
                t('auto.86b6d0d6', '正在读取…')
              ) : unrestricted ? (
                t('settings.unrestrictedKernelOff', '未启用 —— 不受限档按你的要求不加限制')
              ) : (
                <>
                  {kernel.available
                    ? t('auto.b6306b2a', '{{0}}：命令以{{1}}运行。', {
                        0: kernel.platform,
                        1:
                          kernel.backend === 'seatbelt'
                            ? t('auto.96d2f912', 'Seatbelt 沙箱')
                            : kernel.backend === 'appcontainer'
                              ? t('auto.65589bfe', 'AppContainer 容器')
                              : t('auto.e2b85f2a', 'Job Object 进程限额'),
                      })
                    : t('auto.9af53e96', '{{0}}：未启用 —— {{1}}', {
                        0: kernel.platform,
                        1: kernel.reason ?? t('auto.460b3574', '不可用'),
                      })}
                  {kernel.platform === 'Windows' && kernelTier === 'job-limits' && (
                    <span className="mt-1 block text-ink-3">
                      {t(
                        'settings.kernelWindowsWrite',
                        'Windows 默认档：进程限额只限进程数、内存与存活时间，不限制写 —— 命令仍能写到工作区之外。要在系统层挡住写，需要 AppContainer 严格档（部分机器不支持）。',
                      )}
                    </span>
                  )}
                </>
              )
            }
            settingId="kernel-sandbox"
            title={t('auto.0de91e62', '内核沙箱')}
          >
            <StatusPill tone={kernel?.available && !unrestricted ? 'green' : 'neutral'}>
              {kernel === null
                ? t('auto.465c03b2', '读取中')
                : kernel.available && !unrestricted
                  ? t('auto.dfb80223', '已启用')
                  : t('auto.f95ea7f4', '未启用')}
            </StatusPill>
          </SettingRow>
          <SettingRow
            description={t(
              'auto.8a002c0e',
              '内核隔离强度：进程限额由内核限制进程数、内存与存活时间；AppContainer 再挡读（命令读不到未授权的目录），需要系统支持，不支持时自动退回。',
            )}
            settingId="kernel-tier"
            title={t('auto.091a85b2', '内核档位')}
          >
            <SegmentedControl
              disabled={busy || kernelTier === null}
              labels={kernelTierLabels()}
              onChange={(next) => void changeKernelTier(next)}
              options={KERNEL_TIER_OPTIONS}
              value={kernelTier ?? 'job-limits'}
            />
          </SettingRow>
        </SettingsGroup>
      </div>
      <div className="grid gap-2">
        <SettingsGroup
          action={
            <div className="flex items-center gap-1.5">
              <Button
                disabled={busy}
                onClick={() => void toggleKeepAll()}
                size="sm"
                variant="secondary"
              >
                {keepAll ? t('auto.66788dcc', '改为按天保留') : t('auto.45193788', '保留全部')}
              </Button>
              <Button disabled={busy} onClick={() => void refresh()} size="sm" variant="secondary">
                {t('auto.aee88743', '刷新')}
              </Button>
            </div>
          }
          description={t(
            'auto.9ddeca55',
            '最近的命令与文件操作记录，写在本机不上传。默认按天保留最近 7 天（单日超过 8 MB 才裁最旧的并留一条说明）；文件改动可以回滚。',
          )}
          title={t('auto.a6f2fbd7', '执行审计')}
        >
          {events === null ? (
            <SettingRow settingId="audit-list" title={t('auto.86b6d0d6', '正在读取…')}>
              <span />
            </SettingRow>
          ) : events.length === 0 ? (
            <SettingRow settingId="audit-list" title={t('auto.359172f7', '还没有记录')}>
              <span className="text-xs text-ink-3">
                {t('auto.1c1f04f6', 'Agent 执行命令或读写文件后会出现在这里。')}
              </span>
            </SettingRow>
          ) : (
            events.map((event) => (
              <AuditRow
                busy={busy}
                event={event}
                key={event.id}
                onRollback={(id) => void rollback(id)}
              />
            ))
          )}
        </SettingsGroup>
      </div>
    </>
  );
}

/** 一条审计：左边是工具与目标，右边是放行/拦下的状态与回滚。 */
function AuditRow({
  busy,
  event,
  onRollback,
}: {
  busy: boolean;
  event: AuditEvent;
  onRollback: (id: string) => void;
}) {
  const rollbackable = Boolean(event.path) && event.before !== undefined;
  return (
    <SettingRow
      description={
        <>
          {new Date(event.time).toLocaleString('zh-CN')}
          {event.durationMs !== undefined ? ` · ${event.durationMs} ms` : ''}
          {event.reason ? ` · ${event.reason}` : ''}
        </>
      }
      settingId={`audit-${event.id}`}
      title={
        <span className="block truncate" title={event.target}>
          <span className="text-ink-3">{event.tool}</span> {event.target}
        </span>
      }
    >
      <StatusPill tone={event.allowed ? 'green' : 'red'}>
        {event.allowed ? t('auto.78de59f6', '已放行') : t('auto.12c997ce', '已拦下')}
      </StatusPill>
      {rollbackable && (
        <Button disabled={busy} onClick={() => onRollback(event.id)} size="sm" variant="secondary">
          <RotateCcw />
          {t('auto.6518e21a', '回滚')}
        </Button>
      )}
    </SettingRow>
  );
}
