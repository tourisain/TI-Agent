/**
 * 会话行为统计（试验功能）：模型这一路找东西找得怎么样。
 *
 * 缺页＝模型要的证据没拿到，三种口径：
 * 1. 代码检索没命中任何符号；
 * 2. 模块路径解析不到（写入预检报的）；
 * 3. 目标文件读不到。
 *
 * 统计属于「用量与成本」试验功能：子项没开时一个数都不记（默认关闭就别留痕）。
 */
import { experimentEnabled } from '../settings/prefs';

export interface SessionBehavior {
  /** 工具调用次数。 */
  tools: number;
  /** 代码检索次数。 */
  searches: number;
  /** 检索命中次数。 */
  hits: number;
  /** 缺页次数。 */
  gaps: number;
}

const stats = new Map<string, SessionBehavior>();

/** 取（并按需建）某个会话的计数器：返回的对象一直不变，调用方持有引用即可。 */
export function behaviorOf(sessionId: string): SessionBehavior {
  let entry = stats.get(sessionId);
  if (!entry) {
    entry = { tools: 0, searches: 0, hits: 0, gaps: 0 };
    stats.set(sessionId, entry);
  }
  return entry;
}

/** 统计只在「用量与成本」开着时记：总开关关着时子项也不算数。 */
function counting(): boolean {
  return experimentEnabled('usage-cost');
}

/** 记一次工具调用。 */
export function countTool(sessionId: string | null): void {
  if (sessionId && counting()) behaviorOf(sessionId).tools += 1;
}

/** 记一次代码检索：没命中就是一次缺页。 */
export function countSearch(sessionId: string | null, hits: number): void {
  if (!sessionId || !counting()) return;
  const entry = behaviorOf(sessionId);
  entry.searches += 1;
  if (hits > 0) entry.hits += 1;
  else entry.gaps += 1;
}

/** 记一次缺页（路径解析不到、文件读不到）。 */
export function countGap(sessionId: string | null): void {
  if (sessionId && counting()) behaviorOf(sessionId).gaps += 1;
}

/** 会话删掉就丢掉计数：别让幽灵数字一直占着。 */
export function clearBehavior(sessionId: string): void {
  stats.delete(sessionId);
}
