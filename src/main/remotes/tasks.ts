/**
 * 后台命令任务中心：远端跑着的命令（agent 的 bash 调用）在这里有一份活的状态。
 *
 * 远端的任务由 helper 继续跑着，本地只是「问它还在不在」。问多了没有意义：
 * - 手动关掉的命令不再问（用户已经不想看了）；
 * - 远端不可用时不再问（通道自己会重连，回来再说）；
 * - 命令自己结束了就立刻清掉，不留一条僵尸条目。
 *
 * 轮询有退避也有上限：命令跑得慢的时候问太勤只是给网络添麻烦，
 * 网络差的时候更不能空转。
 */
import type { RemoteTask } from '../../shared/remotes';
import { HelperUnavailableError, helperSession, onHelperState } from './helper';
import { targetKey, type RemoteTarget } from './transport';

/** 轮询间隔的下限与上限（毫秒）。上限 30 秒：远端的任务本来就跑得慢。 */
export const POLL_MIN_MS = 1_000;
export const POLL_MAX_MS = 30_000;

/** 连着问不到就翻倍，封顶 POLL_MAX_MS。 */
export function pollDelay(failures: number): number {
  return Math.min(POLL_MIN_MS * 2 ** Math.max(0, failures), POLL_MAX_MS);
}

/** 还该不该问远端：在盯的命令没了、或远端不可用，就不再发请求。 */
export function shouldPoll(state: {
  tracked: number;
  stopped: boolean;
  unavailable: boolean;
}): boolean {
  if (state.stopped || state.unavailable) return false;
  return state.tracked > 0;
}

/** 一台服务器一份盯梢。 */
interface Watch {
  target: RemoteTarget;
  /** 在盯的命令 id。 */
  tracked: Set<string>;
  /** 手动关掉的命令：不再问它还在不在。 */
  closed: Set<string>;
  /** 命令的当前状态（只留还在跑的）。 */
  tasks: Map<string, RemoteTask>;
  /** 连着问不到几次。 */
  failures: number;
  /** 上次问不到的原因（给日志看）。 */
  reason: string;
  /** 远端不可用时为真：这时一个请求都不发。 */
  unavailable: boolean;
  stopped: boolean;
  /** 问过一次没有：之后只给缓存，不因为界面看一眼就多问一次。 */
  polled: boolean;
  /** 正在问：别重叠着问。 */
  polling: boolean;
  timer?: NodeJS.Timeout;
}

const watches = new Map<string, Watch>();

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function watchOf(target: RemoteTarget): Watch {
  const key = targetKey(target);
  let watch = watches.get(key);
  if (!watch) {
    watch = {
      target,
      tracked: new Set(),
      closed: new Set(),
      tasks: new Map(),
      failures: 0,
      reason: '',
      unavailable: false,
      stopped: false,
      polled: false,
      polling: false,
    };
    watches.set(key, watch);
  }
  return watch;
}

/** 排下一次轮询：没有在盯的命令就不排（别再发请求问它还在不在）。 */
function schedule(watch: Watch): void {
  clearTimeout(watch.timer);
  watch.timer = undefined;
  if (
    !shouldPoll({
      tracked: watch.tracked.size,
      stopped: watch.stopped,
      unavailable: watch.unavailable,
    })
  )
    return;
  watch.timer = setTimeout(() => {
    void poll(watch);
  }, pollDelay(watch.failures));
  watch.timer.unref?.();
}

/** 问一次远端：把还在跑的命令收进来，结束掉的与手动关掉的清掉。 */
async function poll(watch: Watch): Promise<void> {
  if (watch.polling) return;
  watch.polling = true;
  try {
    const tasks = await helperSession(watch.target).listTasks();
    watch.failures = 0;
    watch.reason = '';
    watch.unavailable = false;
    const running = new Map(
      tasks.filter((task) => task.state === 'running').map((task) => [task.id, task]),
    );
    for (const id of [...watch.tracked]) {
      const task = running.get(id);
      if (!task) {
        // 命令自己结束了（或远端已经不要它了）：立刻清掉。
        watch.tracked.delete(id);
        watch.tasks.delete(id);
        continue;
      }
      watch.tasks.set(id, task);
    }
    // 远端报的其他命令也收进来（用户可能从别处发起的）。
    for (const task of running.values()) {
      if (watch.closed.has(task.id)) continue;
      watch.tracked.add(task.id);
      watch.tasks.set(task.id, task);
    }
  } catch (error) {
    watch.failures += 1;
    watch.reason = errorText(error);
    // 远端不可用：一个请求都不再发，等通道恢复（状态推送会叫醒它）。
    watch.unavailable = error instanceof HelperUnavailableError;
  } finally {
    watch.polling = false;
    watch.polled = true;
  }
  schedule(watch);
}

/** 远端刚起了一条命令：开始盯它。 */
export function noteRemoteTaskStarted(target: RemoteTarget, taskId: string): void {
  const watch = watchOf(target);
  watch.stopped = false;
  watch.closed.delete(taskId);
  watch.tracked.add(taskId);
  if (!watch.timer) void poll(watch);
}

/** 用户手动关掉了某条命令：不再问它还在不在。 */
export function closeRemoteTask(target: RemoteTarget, taskId: string): void {
  const watch = watchOf(target);
  watch.closed.add(taskId);
  watch.tracked.delete(taskId);
  watch.tasks.delete(taskId);
  schedule(watch);
}

/** 某个连接的活任务快照：第一次问一次，之后给缓存。 */
export async function remoteTasks(target: RemoteTarget): Promise<RemoteTask[]> {
  const watch = watchOf(target);
  if (!watch.polled) await poll(watch);
  return [...watch.tasks.values()];
}

/** 放掉一条连接的盯梢（连接被删掉时）。 */
export function stopRemoteTasks(target: RemoteTarget): void {
  const key = targetKey(target);
  const watch = watches.get(key);
  if (!watch) return;
  watch.stopped = true;
  clearTimeout(watch.timer);
  watch.timer = undefined;
  watches.delete(key);
}

// 通道恢复时把盯梢叫醒：不可用期间一个请求都没发过，这时才继续问。
onHelperState((states) => {
  for (const watch of watches.values()) {
    const state = states.find((item) => item.destination === watch.target.host);
    if (!state) continue;
    const unavailable = state.state === 'unavailable';
    if (unavailable === watch.unavailable) continue;
    watch.unavailable = unavailable;
    if (!unavailable && !watch.stopped) void poll(watch);
  }
});
