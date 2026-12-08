// 定时任务调度：主进程每 30 秒扫一遍到点的任务，到点就建一条新会话跑一遍提示词。
import { askSession, newScheduledSession } from '../agent/session';
import type { TaskItem } from '../../shared/api';
import { systemNotifyToast } from '../notifications/system';
import { finishTaskRun, listTasks } from './store';

const TICK_MS = 30_000;

let timer: ReturnType<typeof setInterval> | undefined;
/** 正在执行的任务：执行期间不再重复触发。 */
const running = new Set<string>();

export function startTaskScheduler(): void {
  if (timer) return;
  timer = setInterval(() => void tick(), TICK_MS);
  void tick();
}

export function stopTaskScheduler(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}

async function tick(): Promise<void> {
  const now = Date.now();
  for (const task of listTasks()) {
    if (!task.enabled || !task.nextRunAt || running.has(task.id)) continue;
    const due = Date.parse(task.nextRunAt);
    if (!Number.isFinite(due) || due > now) continue;
    running.add(task.id);
    void runTask(task)
      .catch((error: unknown) => console.error('[tasks] 任务调度失败', error))
      .finally(() => running.delete(task.id));
  }
}

/** 立即运行一次：不受调度与启用状态限制，同一任务不会并发跑两遍。 */
export async function runTaskNow(id: string): Promise<void> {
  const task = listTasks().find((item) => item.id === id);
  if (!task) throw new Error('任务不存在');
  if (running.has(id)) throw new Error('这个任务正在运行，等它跑完');
  running.add(id);
  try {
    await runTask(task);
  } finally {
    running.delete(id);
  }
}

/** 跑一轮：会话本身就是那一轮的载体，模型答完的结果留在会话里。 */
async function runTask(task: TaskItem): Promise<void> {
  const at = new Date();
  let error: string | null = null;
  let sessionId: string | null = null;
  try {
    const chat = newScheduledSession(task.projectId);
    if (!chat.sessionId) throw new Error('会话创建失败');
    sessionId = chat.sessionId;
    await askSession(chat.sessionId, {
      text: task.prompt,
      attachments: [],
      context: [],
      comments: [],
    });
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
    console.error('[tasks] 定时任务执行失败', task.name, cause);
  }
  finishTaskRun(task.id, { at, error, sessionId });
  // 失败要说一声：成功的结果留在会话里安静放着，不必打扰。
  if (error) systemNotifyToast(`定时任务失败：${task.name}`, error);
}
