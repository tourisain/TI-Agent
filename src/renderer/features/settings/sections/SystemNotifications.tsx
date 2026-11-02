import { useEffect, useState } from 'react';
import { BellOff } from 'lucide-react';
import type { NotificationState, TaskNotificationPrefs } from '../../../../shared/api';
import { Button } from '../../../components/ui/button';
import { Switch } from '@/components/ui/beautifului/atoms/Switch';
import { SettingRow } from '../SettingRow';
import { SettingsGroup } from '../SettingsGroup';
import { errorText } from '../../../workspace/store';
import { errorTitle, showToast } from '../../../app/toasts';
import { t } from '../../../app/i18n';

/** 暂停期限选项与通知中心一致（同一份 workspace_settings 暂停状态）。 */
function snoozeUntil(kind: '30m' | '1h' | 'tomorrow'): string {
  const until = new Date();
  if (kind === '30m') until.setMinutes(until.getMinutes() + 30);
  else if (kind === '1h') until.setHours(until.getHours() + 1);
  else {
    until.setDate(until.getDate() + 1);
    until.setHours(9, 0, 0, 0);
  }
  return until.toISOString();
}

/** 通用 › 系统通知；暂停状态与通知中心同源。 */
export function SystemNotifications() {
  // null 表示尚未读到当前状态，开关保持禁用避免闪烁出错误的默认值。
  const [desktop, setDesktop] = useState<boolean | null>(null);
  const [task, setTask] = useState<TaskNotificationPrefs | null>(null);
  const [snoozedUntil, setSnoozedUntil] = useState<string | null>(null);
  const [snoozeActive, setSnoozeActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const tiAgent = window.tiAgent;
    if (!tiAgent) return;
    let active = true;
    void Promise.all([
      tiAgent.settings.getDesktopNotifications(),
      tiAgent.settings.getTaskNotifications(),
    ])
      .then(([desktopValue, taskValue]) => {
        if (!active) return;
        setDesktop(desktopValue);
        setTask(taskValue);
      })
      .catch((cause) => {
        if (active) setError(errorText(cause));
      });
    // 暂停状态与通知中心共用：订阅广播，任意一端改动两端同步。
    void tiAgent.notifications.getState().then((state) => setSnoozedUntil(state.snoozedUntil));
    const unsubscribe = tiAgent.notifications.onUpdate((state: NotificationState) =>
      setSnoozedUntil(state.snoozedUntil),
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // 暂停到期不自动刷新页面；展示前先按当前时间判断是否仍在暂停期。
  useEffect(() => {
    const check = () =>
      setSnoozeActive(Boolean(snoozedUntil && Date.parse(snoozedUntil) > Date.now()));
    check();
    const timer = window.setInterval(check, 60_000);
    return () => window.clearInterval(timer);
  }, [snoozedUntil]);

  // 浏览器预览没有 preload，只维护选择态；桌面端经主进程持久化。
  const toggleDesktop = async (next: boolean) => {
    if (busy) return;
    setBusy(true);
    const previous = desktop;
    setDesktop(next);
    try {
      setDesktop(
        window.tiAgent ? await window.tiAgent.settings.setDesktopNotifications(next) : next,
      );
    } catch (cause) {
      setDesktop(previous);
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  const toggleTask = async (key: 'completed' | 'failed', next: boolean) => {
    if (busy || task === null) return;
    setBusy(true);
    const previous = task;
    setTask({ ...task, [key]: next });
    try {
      const saved = window.tiAgent
        ? await window.tiAgent.settings.setTaskNotifications({ ...task, [key]: next })
        : ({ ...task, [key]: next } satisfies TaskNotificationPrefs);
      setTask(saved);
    } catch (cause) {
      setTask(previous);
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  const changeSnooze = async (until: string | null) => {
    if (!window.tiAgent) return;
    setBusy(true);
    try {
      const state = await window.tiAgent.notifications.setSnooze(until);
      setSnoozedUntil(state.snoozedUntil);
    } catch (cause) {
      showToast({
        variant: 'error',
        title:
          until === null ? t('auto.eb309bc1', '恢复通知失败') : t('auto.daaaf2a2', '暂停通知失败'),
        description: errorText(cause),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    // 导语只对本组成立，跟着组标题放在容器上方（容器底色承担分组边界）；
    // 「关闭≠停止收集」是防止用户以为关掉后会漏掉通知中心里的消息。
    <div className="grid gap-2">
      <SettingsGroup
        description={t('auto.919cd0ae', '关闭只停用桌面弹窗，通知中心仍会收集。')}
        settingId="system-notifications"
        title={t('auto.94b7513e', '系统通知')}
      >
        <SettingRow settingId="desktop-notifications" title={t('auto.3e7f7290', '桌面通知提醒')}>
          <Switch
            checked={desktop ?? true}
            disabled={desktop === null || busy}
            label={t('auto.3e7f7290', '桌面通知提醒')}
            onChange={(next) => void toggleDesktop(next)}
          />
        </SettingRow>
        <SettingRow settingId="notify-run-failed" title={t('auto.aadc67e1', '任务失败时提醒')}>
          <Switch
            checked={task?.failed ?? true}
            disabled={task === null || busy}
            label={t('auto.aadc67e1', '任务失败时提醒')}
            onChange={(next) => void toggleTask('failed', next)}
          />
        </SettingRow>
        <SettingRow settingId="notify-run-completed" title={t('auto.a27d9dd6', '任务完成时提醒')}>
          <Switch
            checked={task?.completed ?? false}
            disabled={task === null || busy}
            label={t('auto.a27d9dd6', '任务完成时提醒')}
            onChange={(next) => void toggleTask('completed', next)}
          />
        </SettingRow>
        <SettingRow
          description={
            snoozedUntil ? (
              <span className={snoozeActive ? undefined : 'sr-only'} role="status">
                {snoozeActive
                  ? t('auto.408b0213', '已暂停至 {{0}}', {
                      0: new Date(snoozedUntil).toLocaleString('zh-CN'),
                    })
                  : t('auto.f3ae10d7', '上次的暂停已到期。')}
              </span>
            ) : undefined
          }
          settingId="snooze"
          title={t('auto.2c501982', '暂停通知')}
        >
          <div className="flex flex-wrap items-center gap-2">
            {window.tiAgent ? (
              <>
                <Button
                  disabled={busy}
                  onClick={() => void changeSnooze(snoozeUntil('30m'))}
                  size="sm"
                  variant="secondary"
                >
                  {t('auto.a01a28d1', '30 分钟')}
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => void changeSnooze(snoozeUntil('1h'))}
                  size="sm"
                  variant="secondary"
                >
                  {t('auto.5482d1ab', '1 小时')}
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => void changeSnooze(snoozeUntil('tomorrow'))}
                  size="sm"
                  variant="secondary"
                >
                  {t('auto.3e6447b9', '明早 9 点')}
                </Button>
                {snoozedUntil ? (
                  <Button
                    disabled={busy}
                    onClick={() => void changeSnooze(null)}
                    size="sm"
                    variant="ghost"
                  >
                    <BellOff />
                    {t('auto.62d984c3', '恢复通知')}
                  </Button>
                ) : null}
              </>
            ) : (
              <span className="text-xs text-ink-3">
                {t('auto.db6e8f62', '暂停状态仅在桌面端可用。')}
              </span>
            )}
          </div>
        </SettingRow>
      </SettingsGroup>
      {error && (
        <p className="text-xs text-red" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
