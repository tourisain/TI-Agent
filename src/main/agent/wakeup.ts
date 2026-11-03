/**
 * 后台唤醒的注册表。
 *
 * 看屏这类事件不需要用户说话，但模型该看一眼：画面变了就自己醒过来。
 * 唤醒要走 Pi 会话（sendCustomMessage + triggerTurn），而会话在 session.ts 里 ——
 * 用注册表把两件事接起来，谁先加载都无所谓，也不必让两边互相 import。
 */
import type { ImageContent, TextContent } from '@earendil-works/pi-ai';

export interface WakeupMessage {
  customType: string;
  content: (TextContent | ImageContent)[];
  details?: unknown;
}

type Handler = (sessionId: string, message: WakeupMessage) => Promise<void>;

let handler: Handler | null = null;

export function setWakeupHandler(next: Handler): void {
  handler = next;
}

/** 没有注册就当作没听见：没有会话时唤醒本来也无处可去。 */
export function wakeup(sessionId: string, message: WakeupMessage): Promise<void> {
  return handler ? handler(sessionId, message) : Promise.resolve();
}
