/**
 * 任务状态：Agent 正在干什么的一份事实。
 *
 * 长任务（跑测试、装依赖、远程项目）时用户只能盯着聊天页 —— 托盘、置顶条、锁屏提醒
 * 都要读同一份状态。这里只汇总事实与广播变化，不决定任何动作。
 *
 * 五个状态：运行中 / 等待审批 / 已完成 / 失败 / 状态未更新（心跳断了）。
 */
export type TaskState = 'idle' | 'running' | 'awaiting-approval' | 'done' | 'failed' | 'stale';

export interface TaskStatus {
  state: TaskState;
  /** 相关会话（等待审批时是发起审批的那个会话）。 */
  sessionId: string | null;
  /** 一句话说清在等什么、成没成。 */
  detail: string;
  /** 这一轮最后的回复（置顶条当画中画显示）；没有就是空串。 */
  reply: string;
  /** 最后一次状态变化的时刻。 */
  updatedAt: number;
}

/** 心跳断了多久算「状态未更新」：两分钟没动静就不是在跑，是卡住了。 */
const STALE_AFTER_MS = 120_000;
/** 看门狗多久看一次。 */
const WATCH_INTERVAL_MS = 15_000;

let state: TaskState = 'idle';
let sessionId: string | null = null;
let detail = '';
let reply = '';
/** 上一次广播出去的回复：publish 用它判断「只有回复变了」也该通知。 */
let publishedReply = '';
/** 画中画里只放得下这么多字：再多也看不见，还会把窗口撑得没道理。 */
const REPLY_LIMIT = 480;
let updatedAt = Date.now();
let heartbeatAt = 0;
let runActive = false;
let pendingApprovals = 0;
const listeners = new Set<(status: TaskStatus) => void>();

export function currentTaskStatus(): TaskStatus {
  return { state, sessionId, detail, reply, updatedAt };
}

function publish(next: TaskState, nextDetail: string, nextSession: string | null): void {
  // 回复也算变化：一轮跑完紧接着又开一轮时，状态没变，但画中画上那段旧回复得清掉。
  if (
    next === state &&
    nextDetail === detail &&
    nextSession === sessionId &&
    publishedReply === reply
  )
    return;
  publishedReply = reply;
  state = next;
  detail = nextDetail;
  sessionId = nextSession;
  updatedAt = Date.now();
  const snapshot = currentTaskStatus();
  for (const listener of listeners) {
    try {
      listener(snapshot);
    } catch {
      // 监听器自己的问题不能带坏状态机。
    }
  }
}

/** 订阅状态变化；返回退订函数。 */
export function onTaskStatus(listener: (status: TaskStatus) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 一轮开始（或有新进展）：进入运行中，并刷新心跳。 */
export function noteRunStarted(session: string): void {
  runActive = true;
  heartbeatAt = Date.now();
  // 新的一轮：上一条回复不该再挂在置顶条上。
  reply = '';
  if (state === 'running') return;
  publish('running', '正在执行', session);
}

/** 一次工具调用：只刷心跳，不改状态（别把「正在跑」反复广播出去）。 */
export function noteRunProgress(): void {
  heartbeatAt = Date.now();
  if (state === 'stale') publish('running', '正在执行', sessionId);
}

/** 一轮结束：留下结果，下次开跑再改。 */
export function noteRunFinished(
  session: string,
  outcome: 'done' | 'failed' | 'idle' | 'stale',
  summary: string,
  text?: string,
): void {
  runActive = false;
  reply = (text ?? '').trim().slice(0, REPLY_LIMIT);
  publish(outcome, summary, session);
}

/** 有审批挂起：单独标出来 —— 这一步等人，不该被当成「还在跑」。 */
export function noteApprovalPending(session: string, summary: string): void {
  pendingApprovals += 1;
  publish('awaiting-approval', summary, session);
}

/** 审批都答完了：回到运行中（或没有在跑就闲下来）。 */
export function noteApprovalResolved(): void {
  pendingApprovals = Math.max(0, pendingApprovals - 1);
  if (pendingApprovals > 0) return;
  if (runActive) publish('running', '正在执行', sessionId);
  else if (state === 'awaiting-approval') publish('idle', '', null);
}

/** 看门狗：还在跑、但心跳断了 —— 如实说「状态没更新」，别让人以为它还在忙。 */
function watch(): void {
  if (!runActive || state === 'stale') return;
  if (Date.now() - heartbeatAt < STALE_AFTER_MS) return;
  publish('stale', '很久没有新进展了（可能卡住）', sessionId);
}

let timer: NodeJS.Timeout | null = null;

/** 启动看门狗（应用起来时调一次）。 */
export function startTaskStatusWatch(): void {
  if (timer) return;
  timer = setInterval(watch, WATCH_INTERVAL_MS);
  timer.unref?.();
}

/** 状态的中文说法（托盘提示与置顶条用）。 */
export function taskStateLabel(state: TaskState): string {
  switch (state) {
    case 'running':
      return '运行中';
    case 'awaiting-approval':
      return '等待你的确认';
    case 'done':
      return '已完成';
    case 'failed':
      return '失败';
    case 'stale':
      return '状态未更新';
    case 'idle':
      return '';
  }
}
