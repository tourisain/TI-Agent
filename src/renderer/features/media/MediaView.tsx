import { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, Film, ImageIcon, MonitorPlay, RefreshCw } from 'lucide-react';
import type { MediaItem } from '../../../shared/media';
import { Button } from '../../components/ui/button';
import { DesktopOnlyNotice } from '../../components/ui/desktop-only-notice';
import { cn, formatBytes } from '../../lib/utils';
import { errorText, useWorkspaceStore } from '../../workspace/store';
import { errorTitle, showToast } from '../../app/toasts';
import { t } from '../../app/i18n';

export function MediaView() {
  if (!window.tiAgent) {
    return (
      <DesktopOnlyNotice
        description={t('auto.553d1282', '本地视频与图片只读取工作区目录，不联网也不需要账号。')}
        title={t('auto.a70463bd', '视图仅在 TI Agent 桌面端可用')}
      />
    );
  }
  return <DesktopMediaView />;
}

const timeFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' });

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : timeFormat.format(date);
}

/** 条目类型的中文说法：列表里一眼看出是视频还是图片。 */
function kindLabel(item: MediaItem): string {
  return item.kind === 'video' ? t('auto.c20f7618', '视频') : t('auto.d24c10d3', '图片');
}

function DesktopMediaView() {
  const api = window.tiAgent!.media;
  const entries = useWorkspaceStore((state) => state.workspace.entries);
  const [items, setItems] = useState<readonly MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<MediaItem | null>(null);
  const [source, setSource] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await api.list());
      setError(null);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void refresh();
    return api.onChanged(() => void refresh());
  }, [api, refresh]);

  // 换选中项才换预览地址；文件已被移走时地址为空，面板回到占位状态。
  useEffect(() => {
    if (!selected) {
      setSource(null);
      return;
    }
    let cancelled = false;
    api
      .previewUrl(selected.id)
      .then((url: string | null) => {
        if (cancelled) return;
        if (!url) {
          setSelected(null);
          showToast({ variant: 'error', title: t('auto.4eb4467f', '文件已不存在') });
          return;
        }
        setSource(url);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        showToast({ variant: 'error', title: errorTitle.open, description: errorText(reason) });
      });
    return () => {
      cancelled = true;
    };
  }, [api, selected]);

  const projects = useMemo(
    () => new Map(entries.filter((entry) => entry.kind === 'project').map((e) => [e.id, e.name])),
    [entries],
  );

  const openExternally = async (item: MediaItem) => {
    try {
      await api.open(item.id);
    } catch (reason) {
      showToast({ variant: 'error', title: errorTitle.open, description: errorText(reason) });
    }
  };

  return (
    <div className="flex h-full min-h-0 bg-surface">
      <aside
        aria-label={t('auto.6ac9da20', '媒体列表')}
        className="flex w-72 shrink-0 flex-col border-r border-line bg-inset"
      >
        <div className="flex h-10 shrink-0 items-center gap-1 px-2">
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink-2">
            {t('auto.1c5c0671', '视图')}
          </span>
          <Button
            aria-label={t('auto.594770ed', '刷新视图')}
            disabled={loading}
            onClick={() => void refresh()}
            size="icon-xs"
            title={t('auto.aee88743', '刷新')}
            variant="ghost"
          >
            <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {error ? (
            <p className="px-1 py-3 text-xs text-red" role="alert">
              {error}
            </p>
          ) : items.length === 0 ? (
            <div className="grid justify-items-center gap-1.5 px-2 py-8 text-center">
              <MonitorPlay aria-hidden className="size-6 text-ink-3 opacity-50" />
              <p className="text-13 text-ink-2">
                {loading ? t('auto.1986994f', '正在查找…') : t('auto.596b54d3', '还没有视频或图片')}
              </p>
              <p className="text-2xs leading-relaxed text-ink-3">
                {t(
                  'auto.4062396b',
                  '把视频或图片放进工作区目录，或让 Agent 在工作区里生成，它们会出现在这里。',
                )}
              </p>
            </div>
          ) : (
            <ul className="grid gap-0.5">
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    aria-current={selected?.id === item.id}
                    className={cn(
                      'grid w-full gap-0.5 rounded-card px-2 py-1.5 text-left transition-colors duration-150',
                      selected?.id === item.id ? 'bg-hover-2' : 'hover:bg-hover',
                    )}
                    onClick={() => setSelected(item)}
                    type="button"
                  >
                    <span className="truncate text-13 text-ink">{item.name}</span>
                    <span className="truncate text-2xs text-ink-3">
                      {[
                        kindLabel(item),
                        formatBytes(item.size) ?? '0 B',
                        formatTime(item.modifiedAt),
                        item.projectId
                          ? (projects.get(item.projectId) ?? t('auto.d55e16c0', '未命名项目'))
                          : t('auto.37979829', '工作区'),
                      ].join(' · ')}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
      <section className="flex min-w-0 flex-1 flex-col">
        {selected ? (
          <>
            <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-2">
              {selected.kind === 'video' ? (
                <Film aria-hidden className="size-4 shrink-0 text-ink-3" />
              ) : (
                <ImageIcon aria-hidden className="size-4 shrink-0 text-ink-3" />
              )}
              <span className="min-w-0 flex-1 truncate text-13 text-ink">{selected.name}</span>
              <Button onClick={() => void openExternally(selected)} size="sm" variant="outline">
                <ExternalLink className="size-4" />
                {t('auto.f07d1cc6', '用系统默认应用打开')}
              </Button>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center bg-inset p-4">
              {source ? (
                selected.kind === 'video' ? (
                  <video
                    className="max-h-full max-w-full rounded-card"
                    controls
                    key={selected.id}
                    src={source}
                  />
                ) : (
                  <img
                    alt={selected.name}
                    className="max-h-full max-w-full rounded-card object-contain"
                    key={selected.id}
                    src={source}
                  />
                )
              ) : (
                <p className="text-13 text-ink-3">{t('auto.9cbeebf6', '正在准备预览…')}</p>
              )}
            </div>
          </>
        ) : (
          <div className="grid flex-1 place-items-center p-6">
            <div className="grid justify-items-center gap-2 text-center">
              <MonitorPlay aria-hidden className="size-7 text-ink-3 opacity-45" />
              <p className="text-13 text-ink-3">{t('auto.77b51701', '从左侧选择一个视频或图片')}</p>
              <p className="text-xs text-ink-3">
                {t('auto.dec07305', '可以在应用内预览，也可以用系统默认应用打开')}
              </p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
