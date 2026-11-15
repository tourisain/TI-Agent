import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { LocalUsage } from '../../../../shared/usage';
import { Button } from '../../../components/ui/button';
import { formatBytes } from '../../../lib/utils';
import { SettingRow } from '../SettingRow';
import { SettingsGroup } from '../SettingsGroup';
import { t } from '../../../app/i18n';

/**
 * 通用 › 本机资源：TI Agent 在这台机器上占了多少内存与磁盘。
 * 只报数不清理 —— 能清的都在下面的「缓存占用」里，用户的资料不自动动。
 */
export function ResourceUsage() {
  const [usage, setUsage] = useState<LocalUsage | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const tiAgent = window.tiAgent;
    if (!tiAgent) return;
    setBusy(true);
    try {
      setUsage(await tiAgent.usage.local());
    } catch {
      // 量不出来就留空，别拿旧数字糊弄人。
      setUsage(null);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const bytes = (value: number | undefined) =>
    value === undefined
      ? t('settings.usageCalculating', '正在计算…')
      : (formatBytes(value) ?? '0 B');

  return (
    <SettingsGroup
      description={t(
        'settings.usageHint',
        '只统计 TI Agent 自己占的：内存是所有进程加起来，磁盘是本机的应用数据与工作目录。',
      )}
      settingId="resource-usage"
      title={t('settings.usageGroup', '本机资源')}
    >
      <SettingRow
        description={
          usage
            ? t('settings.usageMemoryHint', '共 {{0}} 个进程；关掉应用就能全部释放。', {
                0: String(usage.processCount),
              })
            : t('settings.usageMemoryHintIdle', '关掉应用就能全部释放。')
        }
        settingId="resource-usage-memory"
        title={t('settings.usageMemory', '内存占用')}
      >
        <div className="flex items-center gap-3">
          <span className="text-xs tabular-nums text-ink-3">
            {usage ? bytes(usage.memoryBytes) : bytes(undefined)}
          </span>
          <Button
            aria-label={t('settings.usageRefresh', '重新统计')}
            disabled={busy}
            onClick={() => void refresh()}
            size="sm"
            variant="ghost"
          >
            <RefreshCw className="size-4" />
            {t('settings.usageRefresh', '重新统计')}
          </Button>
        </div>
      </SettingRow>
      <SettingRow
        nested
        settingId="resource-usage-app-data"
        title={t('settings.usageAppData', '应用数据目录')}
      >
        <span className="text-xs tabular-nums text-ink-3">
          {usage ? bytes(usage.disk.appDataBytes) : bytes(undefined)}
        </span>
      </SettingRow>
      <SettingRow
        nested
        settingId="resource-usage-workspace"
        title={t('settings.usageWorkspace', '工作目录')}
      >
        <span className="text-xs tabular-nums text-ink-3">
          {usage ? bytes(usage.disk.workspaceBytes) : bytes(undefined)}
        </span>
      </SettingRow>
      <SettingRow
        nested
        settingId="resource-usage-sessions"
        title={t('settings.usageSessions', '其中：对话记录')}
      >
        <span className="text-xs tabular-nums text-ink-3">
          {usage ? bytes(usage.disk.sessionsBytes) : bytes(undefined)}
        </span>
      </SettingRow>
    </SettingsGroup>
  );
}
