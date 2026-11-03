import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Dialog, HoverCard } from 'radix-ui';
import { Archive, Cloud, Folder, Pencil, Pin, PinOff } from 'lucide-react';
import type { RunStatus } from '../../shared/api';
import { cn } from '../lib/utils';
import { menuPanel } from '../components/ui/menu-styles';
import { dialogOverlay, dialogPanel } from '../components/ui/motion';
import { useSessionRunStatus } from '../sessions/runs';
import { updateSession } from '../sessions/store';
import { errorText } from '../workspace/store';
import { errorTitle, showToast } from '../app/toasts';
import { iconButtonSm, navSubRow, rowActions } from './nav-styles';
import { IconButton } from '../components/ui/beautifului/atoms/IconButton';
import { t } from '../app/i18n';

export interface NavSessionSummary {
  id: string;
  title: string;
  updatedAt: string;
  pinned?: boolean;
}
export type SessionRunBadge = RunStatus | null;
/** 惰性求值：模块级常量在导入时定型，那时语言包还没从主进程加载。 */
const badgeVisual = (): Record<RunStatus, { className: string; label: string }> => ({
  pending: { className: 'bg-bui-accent animate-pulse', label: t('auto.c58918a1', '等待运行') },
  running: { className: 'bg-bui-accent animate-pulse', label: t('auto.1f0eb99b', '运行中') },
  waiting_input: { className: 'bg-orange', label: t('auto.6569c6e6', '等待输入') },
  completed: { className: 'bg-green', label: t('auto.f28461bb', '已完成') },
  failed: { className: 'bg-red', label: t('auto.7e537866', '运行失败') },
  stopped: { className: 'bg-ink-3', label: t('auto.f006455e', '已停止') },
  interrupted: { className: 'bg-ink-3', label: t('auto.88cf2dc0', '已中断') },
});
export function SessionRow({
  session,
  projectName,
  remoteId = null,
  active = false,
  onOpen,
  onDelete,
}: {
  session: NavSessionSummary;
  projectName?: string;
  /** 所属项目是远端时，悬停卡里的项目图标与侧栏一样用云朵。 */
  remoteId?: string | null;
  badge?: SessionRunBadge;
  active?: boolean;
  onOpen: (id: string) => void;
  /** 兼容装配接口名；此回调现在仅归档。 */
  onDelete?: (id: string) => void | Promise<void>;
}) {
  const ProjectIcon = remoteId ? Cloud : Folder;
  const title = session.title || t('auto.ea4b29f5', '新对话');
  const badge = useSessionRunStatus(session.id);
  const visual = badge === null ? null : badgeVisual()[badge];
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  useEffect(() => {
    if (!confirming) return;
    const cancel = (event: PointerEvent) => {
      if (!(event.target instanceof Element && event.target.closest('[data-archive-confirm]')))
        setConfirming(false);
    };
    const cancelOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setConfirming(false);
    };
    document.addEventListener('pointerdown', cancel);
    document.addEventListener('keydown', cancelOnEscape);
    return () => {
      document.removeEventListener('pointerdown', cancel);
      document.removeEventListener('keydown', cancelOnEscape);
    };
  }, [confirming]);
  const change = async (archive: boolean) => {
    if (busy) return;
    if (archive && !confirming) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    setBusy(true);
    try {
      if (archive) await onDelete?.(session.id);
      else await updateSession(session.id, { pinned: !session.pinned });
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.operation, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };
  const openRename = () => {
    setDraftTitle(session.title);
    setRenameError(null);
    setRenaming(true);
  };
  /** 保存新标题：空白标题不提交，免得把会话名抹成空串。 */
  const saveRename = async (event: FormEvent) => {
    event.preventDefault();
    const next = draftTitle.trim();
    if (!next) {
      setRenameError(t('auto.015edb6a', '标题不能为空'));
      return;
    }
    setBusy(true);
    try {
      await updateSession(session.id, { title: next });
      setRenaming(false);
      showToast({ variant: 'success', title: t('auto.27586f18', '已重命名') });
    } catch (cause) {
      setRenameError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={navSubRow(active)}>
      <HoverCard.Root>
        <HoverCard.Trigger asChild>
          <button
            aria-current={active ? 'page' : undefined}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
            onClick={() => onOpen(session.id)}
            type="button"
          >
            {visual && (
              <span
                role="img"
                aria-label={visual.label}
                className={cn('size-1.5 shrink-0 rounded-full', visual.className)}
              />
            )}
            <span className={cn('sidebar-title min-w-0 flex-1 text-13', active && 'font-medium')}>
              {title}
            </span>
            {session.pinned && (
              <Pin
                className="size-3 shrink-0 text-ink-3"
                aria-label={t('auto.fb47db5e', '已置顶')}
              />
            )}
          </button>
        </HoverCard.Trigger>
        <HoverCard.Portal>
          <HoverCard.Content
            side="right"
            align="start"
            className={cn(menuPanel, 'grid max-w-80 gap-1.5 p-3 text-xs')}
            sideOffset={8}
          >
            <span className="break-words font-medium">{title}</span>
            <span className="flex items-center gap-1.5 text-ink-3">
              <ProjectIcon className="size-3.5" aria-hidden="true" />
              {projectName ?? t('auto.f0603079', '随聊')}
              {visual && ` · ${visual.label}`}
            </span>
          </HoverCard.Content>
        </HoverCard.Portal>
      </HoverCard.Root>
      {confirming ? (
        <Button
          data-archive-confirm=""
          size="sm"
          variant="destructive"
          className="h-6 px-2 text-xs"
          disabled={busy}
          onBlur={() => setConfirming(false)}
          onClick={() => void change(true)}
        >
          {t('auto.7850c90d', '确认归档')}
        </Button>
      ) : (
        <div className={cn(rowActions, active ? 'bg-hover-2' : 'bg-hover')}>
          <IconButton
            disabled={busy}
            aria-label={`${session.pinned ? t('auto.c92179b7', '取消置顶') : t('auto.173f88d2', '置顶')} ${title}`}
            title={session.pinned ? t('auto.c92179b7', '取消置顶') : t('auto.173f88d2', '置顶')}
            className={iconButtonSm}
            onClick={() => void change(false)}
          >
            {session.pinned ? <PinOff /> : <Pin />}
          </IconButton>
          <IconButton
            disabled={busy}
            aria-label={t('auto.104b2859', '重命名 {{0}}', { 0: title })}
            title={t('auto.26ddc38f', '重命名对话')}
            className={iconButtonSm}
            onClick={openRename}
          >
            <Pencil />
          </IconButton>
          {onDelete && (
            <IconButton
              disabled={busy}
              aria-label={t('auto.e2439cd5', '归档 {{0}}', { 0: title })}
              title={t('auto.8553ed76', '归档对话')}
              className={iconButtonSm}
              onClick={() => void change(true)}
            >
              <Archive />
            </IconButton>
          )}
        </div>
      )}
      {/* 重命名弹窗：只在打开时装，行多时不用给每行留一套弹窗结构。 */}
      {renaming && (
        <Dialog.Root open onOpenChange={(open) => !open && setRenaming(false)}>
          <Dialog.Portal>
            <Dialog.Overlay className={dialogOverlay} />
            <Dialog.Content className={cn(dialogPanel, 'max-w-md')}>
              <Dialog.Title className="text-base font-semibold">
                {t('auto.26ddc38f', '重命名对话')}
              </Dialog.Title>
              <Dialog.Description className="mt-2 text-xs text-ink-3">
                {t('auto.664284a8', '标题会显示在会话列表与标签页上。')}
              </Dialog.Description>
              <form onSubmit={(event) => void saveRename(event)} className="mt-4 grid gap-4">
                <label className="grid gap-2 text-13">
                  {t('auto.c3405f8c', '标题')}
                  <Input
                    autoFocus
                    autoComplete="off"
                    aria-label={t('auto.2c3242e7', '新标题')}
                    maxLength={60}
                    value={draftTitle}
                    onChange={(event) => setDraftTitle(event.target.value)}
                  />
                </label>
                {renameError && (
                  <p role="alert" className="text-xs [overflow-wrap:anywhere] text-red">
                    {renameError}
                  </p>
                )}
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" disabled={busy} onClick={() => setRenaming(false)}>
                    {t('auto.2cd0f3be', '取消')}
                  </Button>
                  <Button type="submit" disabled={busy}>
                    {t('auto.a3030bf8', '保存')}
                  </Button>
                </div>
              </form>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </div>
  );
}
