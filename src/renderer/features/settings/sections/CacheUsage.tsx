import { useCallback, useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { CacheEntry } from '../../../../shared/cache';
import { Button } from '../../../components/ui/button';
import { formatBytes } from '../../../lib/utils';
import { SettingRow } from '../SettingRow';
import { SettingsGroup } from '../SettingsGroup';
import { errorText } from '../../../workspace/store';
import { showToast } from '../../../app/toasts';
import { t } from '../../../app/i18n';

/**
 * 通用 › 缓存占用：按类目列出（界面缓存 / 崩溃日志 / 仓库索引），每类能单独清，也能一次全清。
 * 每类都写清「清掉会失去什么」——缓存不是垃圾，用户要知道自己丢的是什么。
 * 量一次要扫盘，量完之前不显示数字也不让点。
 */
export function CacheUsage() {
  const [entries, setEntries] = useState<readonly CacheEntry[] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const tiAgent = window.tiAgent;
    if (!tiAgent) return;
    try {
      setEntries(await tiAgent.cache.list());
    } catch {
      // 量不出来就保持「正在计算」，用户仍可点清除（清理本身不依赖这个数）。
      setEntries(null);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const total = entries?.reduce((sum, entry) => sum + entry.bytes, 0) ?? null;

  const clearItem = async (entry: CacheEntry) => {
    const tiAgent = window.tiAgent;
    if (!tiAgent || busy) return;
    setBusy(entry.id);
    try {
      const result = await tiAgent.cache.clearItem(entry.id);
      void refresh();
      const freed = formatBytes(result.freed);
      showToast({
        variant: 'success',
        title: freed
          ? t('auto.4d13dd89', '已清除 {{0}}', { 0: freed })
          : t('auto.440cbcf0', '没有可清除的缓存'),
        description: result.blocked
          ? t('auto.24609eaf', '部分文件正被占用，重启应用后可再清除。')
          : undefined,
      });
    } catch (cause) {
      showToast({
        variant: 'error',
        title: t('auto.2c87c7a3', '清除缓存失败'),
        description: errorText(cause),
      });
    } finally {
      setBusy(null);
    }
  };

  const clearAll = async () => {
    const tiAgent = window.tiAgent;
    if (!tiAgent || busy) return;
    setBusy('all');
    try {
      const result = await tiAgent.cache.clear();
      setConfirming(false);
      void refresh();
      const freed = formatBytes(result.freed);
      showToast({
        variant: 'success',
        title: freed
          ? t('auto.4d13dd89', '已清除 {{0}}', { 0: freed })
          : t('auto.440cbcf0', '没有可清除的缓存'),
        // 删不掉的文件是这台机器当时的状态，说明白比假装清干净好。
        description: result.blocked
          ? t('auto.24609eaf', '部分文件正被占用，重启应用后可再清除。')
          : undefined,
      });
    } catch (cause) {
      showToast({
        variant: 'error',
        title: t('auto.2c87c7a3', '清除缓存失败'),
        description: errorText(cause),
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <SettingsGroup settingId="cache-usage">
      <SettingRow
        description={t(
          'auto.49e72676',
          '这些都是能自动重建的东西：清了不会丢资料，只是下次要多花一点时间。',
        )}
        settingId="cache-usage"
        title={
          <span className="flex items-baseline gap-2">
            {t('auto.b69a8907', '缓存占用{{0}}', { 0: ' ' })}
            <span className="text-xs font-normal tabular-nums text-ink-3">
              {total === null ? t('auto.e1fa1bf0', '正在计算…') : (formatBytes(total) ?? '0 B')}
            </span>
          </span>
        }
      >
        {confirming ? (
          <div className="flex items-center gap-2">
            <Button
              disabled={!!busy}
              onClick={() => void clearAll()}
              size="sm"
              variant="destructive"
            >
              {t('auto.84ab169a', '确认全部清除')}
            </Button>
            <Button
              disabled={!!busy}
              onClick={() => setConfirming(false)}
              size="sm"
              variant="ghost"
            >
              {t('auto.2cd0f3be', '取消')}
            </Button>
          </div>
        ) : (
          <Button
            aria-label={t('auto.d2820dbf', '清除全部缓存')}
            disabled={!entries || !!busy}
            onClick={() => setConfirming(true)}
            size="sm"
            variant="outline"
          >
            <Trash2 className="size-4" />
            {t('auto.6ef0acce', '全部清除')}
          </Button>
        )}
      </SettingRow>
      {(entries ?? []).map((entry) => (
        <SettingRow
          description={entry.description}
          key={entry.id}
          nested
          settingId={`cache-usage-${entry.id}`}
          title={
            <span className="flex items-baseline gap-2">
              {entry.label}{' '}
              <span className="text-xs font-normal tabular-nums text-ink-3">
                {formatBytes(entry.bytes) ?? '0 B'}
              </span>
            </span>
          }
        >
          <Button
            aria-label={t('auto.5656f34d', '清除{{0}}', { 0: entry.label })}
            disabled={!!busy}
            onClick={() => void clearItem(entry)}
            size="sm"
            variant="ghost"
          >
            <Trash2 className="size-4" />
            {t('auto.bce23772', '清除')}
          </Button>
        </SettingRow>
      ))}
    </SettingsGroup>
  );
}
