// 定时任务的存储：整份列表存进 workspace_settings 的一个 JSON 键，不动数据库 schema
// （改了 schema 老用户的数据目录就打不开了）。
import { randomUUID } from 'node:crypto';
import { BrowserWindow } from 'electron';
import { z } from 'zod';
import type { TaskItem } from '../../shared/api';
import { advanceAfterRun, nextRunAt } from '../../shared/api';
import { readSetting, writeSetting } from '../settings/prefs';

const TASKS_KEY = 'scheduled-tasks';

const scheduleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('once'), at: z.string().datetime() }),
  z.object({ kind: z.literal('daily'), time: z.string().regex(/^\d{2}:\d{2}$/) }),
  z.object({
    kind: z.literal('interval'),
    every: z.number().int().positive(),
    unit: z.enum(['minute', 'hour']),
  }),
]);

const taskSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  prompt: z.string().min(1),
  schedule: scheduleSchema,
  enabled: z.boolean(),
  projectId: z.string().nullable(),
  lastRunAt: z.string().nullable(),
  nextRunAt: z.string().nullable(),
  lastError: z.string().nullable(),
});

const saveSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().trim().min(1, '请输入任务名称').max(120),
  prompt: z.string().trim().min(1, '请输入提示词').max(20_000),
  schedule: scheduleSchema,
  projectId: z.string().min(1).nullable().optional(),
});

/** 读出全部任务：JSON 坏了就当没有任务；单条不合规只丢这一条，不连累其它任务。 */
export function listTasks(): TaskItem[] {
  const raw = readSetting(TASKS_KEY);
  if (raw === undefined) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const tasks: TaskItem[] = [];
  for (const item of parsed) {
    const result = taskSchema.safeParse(item);
    if (result.success) tasks.push(result.data);
  }
  return tasks;
}

function writeTasks(tasks: TaskItem[]): void {
  writeSetting(TASKS_KEY, JSON.stringify(tasks));
  // 任务列表变了就通知界面：后台定时任务跑完也要让页面上的上次/下次时间刷新。
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('tasks:changed');
  }
}

function toIso(date: Date | null): string | null {
  return date ? date.toISOString() : null;
}

/** 新建或改一条任务；调度变了就重算下次执行时间。 */
export function saveTask(input: unknown): TaskItem {
  const parsed = saveSchema.parse(input);
  const tasks = listTasks();
  const index = parsed.id ? tasks.findIndex((task) => task.id === parsed.id) : -1;
  const current = index >= 0 ? tasks[index]! : undefined;
  if (parsed.id && !current) throw new Error('任务不存在');
  const task: TaskItem = {
    id: current?.id ?? randomUUID(),
    name: parsed.name,
    prompt: parsed.prompt,
    schedule: parsed.schedule,
    enabled: current?.enabled ?? true,
    projectId: parsed.projectId ?? null,
    lastRunAt: current?.lastRunAt ?? null,
    // 调度改了就得重排：停用的任务没有下次执行时间。
    nextRunAt: (current?.enabled ?? true) ? toIso(nextRunAt(parsed.schedule, new Date())) : null,
    lastError: current?.lastError ?? null,
  };
  if (index >= 0) tasks[index] = task;
  else tasks.push(task);
  writeTasks(tasks);
  return task;
}

export function removeTask(id: string): void {
  writeTasks(listTasks().filter((task) => task.id !== id));
}

/** 停用即清掉下次执行时间；重新启用时按当前时刻重排。 */
export function setTaskEnabled(id: string, enabled: boolean): TaskItem {
  const tasks = listTasks();
  const index = tasks.findIndex((task) => task.id === id);
  if (index < 0) throw new Error('任务不存在');
  const task: TaskItem = {
    ...tasks[index]!,
    enabled,
    nextRunAt: enabled ? toIso(nextRunAt(tasks[index]!.schedule, new Date())) : null,
  };
  tasks[index] = task;
  writeTasks(tasks);
  return task;
}

/** 调度器回写一次执行的结果：记下执行时间并排下一次；一次任务没有下一次，跑完即停用。 */
export function finishTaskRun(id: string, result: { at: Date; error: string | null }): void {
  const tasks = listTasks();
  const index = tasks.findIndex((task) => task.id === id);
  if (index < 0) return;
  const current = tasks[index]!;
  const next = advanceAfterRun(current.schedule, result.at);
  const enabled = current.enabled && next !== null;
  tasks[index] = {
    ...current,
    enabled,
    lastRunAt: result.at.toISOString(),
    nextRunAt: enabled ? toIso(next) : null,
    lastError: result.error,
  };
  writeTasks(tasks);
}
