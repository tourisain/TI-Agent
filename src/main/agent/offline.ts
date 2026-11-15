/**
 * 离线模式：Agent 不再与公网上的服务通信。
 *
 * 闸门放两处，缺一不可：
 * 1. 选服务时把云端提供商整个排除（`usableLlmProviders`）—— 钉死了云端模型的会话会显示
 *    「模型不可用」，而不是偷偷把内容发出去；
 * 2. 发请求前再挡一次用户自填的地址（转写、语义召回这类「转写服务地址 / 语义服务地址」）。
 */
import { isLoopbackUrl } from '../../shared/llm';
import { savedOfflineMode } from '../settings/prefs';

/** 当前是否处于离线模式。读不到设置就按「不离线」走 —— 读设置失败不该把整轮对话带崩。 */
export function offlineMode(): boolean {
  try {
    return savedOfflineMode();
  } catch {
    return false;
  }
}

/** 离线模式下只许本机地址：云端地址一律拒绝，并说清为什么。 */
export function assertLocalEndpoint(url: string, what: string): void {
  if (!offlineMode() || !url) return;
  if (isLoopbackUrl(url)) return;
  throw new Error(`离线模式下${what}只能用本机地址`);
}
