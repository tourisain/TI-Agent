/** 定时任务：到点后应用自己建一条会话，把提示词交给模型执行。 */

/** 一次执行的留档：只留最近几次，用来判断「上次到底成没成、结果在哪」。 */
export interface TaskRunRecord {
  readonly at: string;
  readonly ok: boolean;
  readonly error: string | null;
  /** 这次执行创建的会话；点一下就能打开结果。 */
  readonly sessionId: string | null;
}

const MINUTE_MS = 60_000;

/** 调度方式：一次指定时刻、每天某时刻，或每隔一段时间。 */
export type TaskSchedule =
  | { readonly kind: 'once'; readonly at: string }
  | { readonly kind: 'daily'; readonly time: string }
  | { readonly kind: 'interval'; readonly every: number; readonly unit: 'minute' | 'hour' };

export interface TaskItem {
  readonly id: string;
  readonly name: string;
  /** 到点后交给模型的正文。 */
  readonly prompt: string;
  readonly schedule: TaskSchedule;
  readonly enabled: boolean;
  /** 所属项目；null 表示通用会话。 */
  readonly projectId: string | null;
  readonly lastRunAt: string | null;
  readonly nextRunAt: string | null;
  /** 上次执行的失败原因；成功时为 null。 */
  readonly lastError: string | null;
  /** 上次执行创建的会话；没跑过为 null。 */
  readonly lastSessionId: string | null;
  /** 最近几次执行（新的在前，最多 5 条）。 */
  readonly runs: readonly TaskRunRecord[];
}

export interface TaskSaveInput {
  /** 不传表示新建。 */
  readonly id?: string;
  readonly name: string;
  readonly prompt: string;
  readonly schedule: TaskSchedule;
  readonly projectId?: string | null;
}

export interface TasksApi {
  list(): Promise<readonly TaskItem[]>;
  save(input: TaskSaveInput): Promise<TaskItem>;
  remove(id: string): Promise<void>;
  setEnabled(id: string, enabled: boolean): Promise<TaskItem>;
  /** 只改名，不动调度与提示词。 */
  rename(id: string, name: string): Promise<TaskItem>;
  /** 立刻跑一次：不受调度与启用状态限制，同一任务不会并发跑两遍。 */
  runNow(id: string): Promise<void>;
  /** 任务列表变化（含后台定时任务跑完）：界面据此刷新上次/下次执行时间。 */
  onChanged(listener: () => void): () => void;
}

/** 间隔任务的周期长度（分钟）；其余调度没有周期。 */
export function scheduleIntervalMinutes(schedule: TaskSchedule): number {
  if (schedule.kind !== 'interval') return 0;
  return schedule.unit === 'hour' ? schedule.every * 60 : schedule.every;
}

/**
 * 下一次触发时刻：一次任务就是它自己（过期也不改，改了就等于没排上）；
 * 每天取 from 之后的下一个该时刻；间隔取一个周期之后。
 */
export function nextRunAt(schedule: TaskSchedule, from: Date): Date | null {
  if (schedule.kind === 'once') {
    const at = new Date(schedule.at);
    return Number.isNaN(at.getTime()) ? null : at;
  }
  if (schedule.kind === 'interval') {
    return new Date(from.getTime() + scheduleIntervalMinutes(schedule) * MINUTE_MS);
  }
  const parts = schedule.time.split(':');
  const hour = Number(parts[0]);
  const minute = Number(parts[1]);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  const at = new Date(from);
  at.setHours(hour, minute, 0, 0);
  if (at.getTime() <= from.getTime()) at.setDate(at.getDate() + 1);
  return at;
}

/** 跑完之后的下一个触发时刻：一次任务没有下一次。 */
export function advanceAfterRun(schedule: TaskSchedule, firedAt: Date): Date | null {
  if (schedule.kind === 'once') return null;
  return nextRunAt(schedule, firedAt);
}
