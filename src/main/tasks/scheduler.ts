// 定时任务调度：主进程每 30 秒扫一遍到点的任务，到点就建一条新会话跑一遍提示词。
import { askSession, newScheduledSession } from '../agent/session';
import type { TaskItem } from '../../shared/api';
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

/** 跑一轮：会话本身就是那一轮的载体，模型答完的结果留在会话里。 */
async function runTask(task: TaskItem): Promise<void> {
  const at = new Date();
  let error: string | null = null;
  try {
    const chat = newScheduledSession(task.projectId);
    if (!chat.sessionId) throw new Error('会话创建失败');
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
  finishTaskRun(task.id, { at, error });
}
