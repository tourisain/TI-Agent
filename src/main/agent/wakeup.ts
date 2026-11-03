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

/**
 * 唤醒后这一轮的内容：回合结束时才知道模型说了什么，那时才弹结果窗、才朗读。
 *
 * 记的是模型看到的那张图（base64，不带 data URL 前缀）。
 */
const pending = new Map<string, string>();

export function setWakeupHandler(next: Handler): void {
  handler = next;
}

/** 记下这一轮是看屏唤醒的。 */
export function rememberWakeup(sessionId: string, image: string): void {
  pending.set(sessionId, image);
}

/** 取走并清掉：一回合用一次。 */
export function takeWakeup(sessionId: string): string | null {
  const image = pending.get(sessionId) ?? null;
  pending.delete(sessionId);
  return image;
}

/** 没有注册就当作没听见：没有会话时唤醒本来也无处可去。 */
export function wakeup(sessionId: string, message: WakeupMessage): Promise<void> {
  return handler ? handler(sessionId, message) : Promise.resolve();
}
