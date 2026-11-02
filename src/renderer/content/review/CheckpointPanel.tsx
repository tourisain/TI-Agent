// 自动检查点（试验功能）：本会话留下的代码快照，可恢复到工作区。
//
// 恢复只改工作区文件：分支、暂存区与提交历史都不动。恢复前先列出会动的文件让用户确认。
import { useCallback, useEffect, useState } from 'react';
import { Dialog } from 'radix-ui';
import { History, RotateCcw } from 'lucide-react';
import type { CheckpointRestoreView, CheckpointView } from '../../../shared/api';
import { errorText } from '../../workspace/store';
import { errorTitle, showToast } from '../../app/toasts';
import { useExperimentEnabled } from '../../features/settings/experimental';
import { t } from '../../app/i18n';

export function CheckpointPanel({ sessionId }: { sessionId: string }) {
  const enabled = useExperimentEnabled('checkpoint');
  const [items, setItems] = useState<CheckpointView[] | null>(null);
  const [pending, setPending] = useState<{ id: string; view: CheckpointRestoreView } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!window.tiAgent) return;
    try {
      setItems(await window.tiAgent.chat.listCheckpoints(sessionId));
    } catch {
      setItems([]);
    }
  }, [sessionId]);

  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);

  if (!enabled || !items || items.length === 0) return null;

  const preview = async (id: string) => {
    if (!window.tiAgent) return;
    setBusy(true);
    try {
      setPending({ id, view: await window.tiAgent.chat.previewCheckpoint(sessionId, id) });
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.read, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    if (!window.tiAgent || !pending) return;
    setBusy(true);
    try {
      const result = await window.tiAgent.chat.restoreCheckpoint(sessionId, pending.id);
      showToast({
        variant: 'success',
        title: t('auto.2b077e98', '已恢复到该检查点'),
        description: t('auto.0f222723', '写回 {{0}} 个文件', { 0: result.restored.length }),
      });
      setPending(null);
      await load();
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.restore, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      aria-label={t('auto.d3f999d9', '本会话检查点')}
      className="shrink-0 border-b border-line px-3 py-2"
    >
      <div className="flex items-center gap-2">
        <History aria-hidden className="size-3.5 shrink-0 text-ink-3" />
        <span className="text-xs text-ink-3">{t('auto.d3f999d9', '本会话检查点')}</span>
        <span className="text-2xs text-ink-3">
          {t('auto.724bda60', '每一轮结束留一份，可回到任意一轮')}
        </span>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {items.map((item) => (
          <div
            className="flex items-center gap-1.5 rounded-control bg-field px-2 py-1 text-xs"
            key={item.id}
          >
            <span className="max-w-40 truncate text-ink-2" title={item.message}>
              {item.message}
            </span>
            <span className="shrink-0 text-2xs text-ink-3">{item.id.slice(0, 7)}</span>
            <button
              className="shrink-0 text-2xs text-ink-3 transition-colors duration-150 hover:text-ink"
              disabled={busy}
              onClick={() => void preview(item.id)}
              type="button"
            >
              {t('auto.e0534b8a', '恢复')}
            </button>
          </div>
        ))}
      </div>
      <Dialog.Root onOpenChange={(open) => !open && setPending(null)} open={pending !== null}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/30" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[min(32rem,90vw)] -translate-x-1/2 -translate-y-1/2 rounded-card bg-surface p-5 shadow-raised">
            <Dialog.Title className="text-15 font-medium">
              {t('auto.3fdc71e4', '恢复到这个检查点')}
            </Dialog.Title>
            <Dialog.Description className="mt-1 text-xs leading-relaxed text-ink-3">
              {t(
                'auto.1ebe8bc0',
                '只改工作区文件：你的分支、暂存区与提交历史都不动。检查点之后新建的文件不会被删除。',
              )}
            </Dialog.Description>
            <div className="mt-3 max-h-56 overflow-auto rounded-control bg-field px-2.5 py-2 text-xs">
              {pending?.view.files.length === 0 ? (
                <p className="text-ink-3">
                  {t('auto.f998bbe7', '工作区与这个检查点一致，没有要写回的文件。')}
                </p>
              ) : (
                pending?.view.files.map((path) => (
                  <p className="truncate text-ink-2" key={path} title={path}>
                    {path}
                  </p>
                ))
              )}
              {pending && pending.view.kept.length > 0 && (
                <p className="mt-1 text-ink-3">
                  {t('auto.a1102e9c', '另有 {{0}} 个检查点之后新建的文件保持不动。', {
                    0: pending.view.kept.length,
                  })}
                </p>
              )}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                className="rounded-control px-3 py-1.5 text-13 text-ink-2 transition-colors duration-150 hover:bg-hover"
                onClick={() => setPending(null)}
                type="button"
              >
                {t('auto.2cd0f3be', '取消')}
              </button>
              <button
                className="flex items-center gap-1.5 rounded-control bg-accent px-3 py-1.5 text-13 font-medium text-white transition-opacity duration-150 disabled:opacity-50"
                disabled={busy || !pending || pending.view.files.length === 0}
                onClick={() => void restore()}
                type="button"
              >
                <RotateCcw aria-hidden className="size-3.5" />
                {t('auto.51e44d56', '确认恢复')}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
