/**
 * 系统「打开方式」进来的文件：建一条新的随聊会话，把附件交给它，然后切过去。
 *
 * 订阅放在渲染层入口（main.tsx）只挂一次：这是个全局通道，挂在某个组件里会因为视图切换丢掉事件。
 */
import { useChatDrafts } from './drafts';
import { useNavigationStore } from '../../navigation/view';
import type { ChatMediaView } from '../../../shared/api';

/** 建会话 → 排队附件 → 打开。返回是否接住了。 */
export async function receiveFileDraft(views: readonly ChatMediaView[]): Promise<boolean> {
  if (!views.length) return false;
  const sessionId = await useNavigationStore.getState().newChat(null);
  if (!sessionId) return false;
  useChatDrafts.getState().queueAttachments(sessionId, [...views]);
  useNavigationStore.getState().openChat(sessionId, null);
  return true;
}

let started = false;

/** 挂上主进程的推送；重复调用无副作用（StrictMode 会调两次）。 */
export function startOpenDraftBridge(): void {
  if (started) return;
  started = true;
  window.tiAgent?.chat?.onOpenDraft?.((views) => {
    void receiveFileDraft(views).catch((error: unknown) =>
      console.error('[open-draft] failed to open file', error),
    );
  });
}
