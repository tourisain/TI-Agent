// 强制更新弹窗：要么更新要么退出；用户正在对话或有任务时不弹，等空闲了再弹。
import { Dialog } from 'radix-ui';
import { Button } from '../../components/ui/button';
import { dialogOverlay, dialogPanel } from '../../components/ui/motion';
import { cn } from '../../lib/utils';
import { useUpdateState, runUpdateAction } from './update';
import { useRuns } from '../../sessions/runs';
import { errorTitle, showToast } from '../../app/toasts';
import { errorText } from '../../workspace/store';
import { t } from '../../app/i18n';

export function UpdatePrompt() {
  const state = useUpdateState((snapshot) => snapshot.snapshot);
  const preparing = useUpdateState((snapshot) => snapshot.preparingInstall);
  const dismissedVersion = useUpdateState((snapshot) => snapshot.dismissedVersion);
  const installing = state?.phase === 'installing';
  const busy = preparing || installing;
  const version = state?.version ?? state?.currentVersion;
  const ready = state?.phase === 'ready';

  // 用户正在对话或有任务在跑时先不弹：强制更新会关掉应用，不能把正在进行的活打断。
  // 任务一结束这个组件会重渲，空闲时再弹出来。
  const agentBusy = useRuns((state) =>
    Object.values(state.bySession).some(
      (run) => run.status === 'running' || run.status === 'pending',
    ),
  );

  if (!busy && (!state || !ready || dismissedVersion === version || agentBusy)) return null;

  const dismiss = () => useUpdateState.setState({ dismissedVersion: version ?? null });
  const choose = async (action: () => Promise<boolean>) => {
    if (await action()) dismiss();
  };

  return (
    <Dialog.Root
      // Esc 与点遮罩只是关掉弹窗，不代为决定：那一行仍然留着「安装更新」。
      onOpenChange={(open) => !busy && !open && dismiss()}
      open
    >
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlay} />
        <Dialog.Content
          className={cn(dialogPanel, 'max-w-sm')}
          onEscapeKeyDown={(event) => {
            if (busy) event.preventDefault();
          }}
          onPointerDownOutside={(event) => {
            if (busy) event.preventDefault();
          }}
        >
          <Dialog.Title className="text-base font-semibold">
            {busy
              ? installing
                ? t('auto.c4a6ce55', '正在打开安装向导')
                : t('auto.086a8416', '正在备份并保存工作区')
              : state?.version
                ? t('auto.251e50cc', '必须更新到 {{0}}', { 0: state.version })
                : t('auto.af0d5067', '必须更新')}
          </Dialog.Title>
          {/* 进行中不再解释细节：这一步用户只需等，备份与退出已经发生在点按钮之前。 */}
          {!busy && (
            <Dialog.Description className="mt-2 text-xs leading-relaxed text-ink-3">
              {t(
                'auto.1c5e1e95',
                '这个版本必须安装后才能继续使用。安装前会自动备份对话与资料；退出会直接关掉 TI Agent。',
              )}
            </Dialog.Description>
          )}
          {!busy && (
            <div className="mt-4 flex justify-end gap-2">
              {/* 默认聚焦「立即更新」：这是必须装的更新，回车就该直接走安装。
                「退出 TI Agent」在次要位：装不上（断网等）时至少能自己走人。 */}
              <Button autoFocus onClick={() => void choose(() => runUpdateAction('install'))}>
                {t('auto.12487bef', '立即更新')}
              </Button>
              <Button
                onClick={() =>
                  void choose(async () => {
                    try {
                      await window.tiAgent!.update.quit();
                      return true;
                    } catch (cause) {
                      showToast({
                        variant: 'error',
                        title: errorTitle.exit,
                        description: errorText(cause),
                      });
                      return false;
                    }
                  })
                }
                variant="secondary"
              >
                {t('auto.06868084', '退出 TI Agent')}
              </Button>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
