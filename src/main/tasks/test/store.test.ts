import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn() },
}));
vi.mock('../../database', () => ({ getDatabase: vi.fn() }));
import { getDatabase } from '../../database';
import {
  finishTaskRun,
  listTasks,
  removeTask,
  renameTask,
  saveTask,
  setTaskEnabled,
} from '../store';

let db: DatabaseSync;
beforeEach(() => {
  vi.clearAllMocks();
  db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);');
  vi.mocked(getDatabase).mockReturnValue({
    prepare: (sql: string) => db.prepare(sql),
  } as unknown as ReturnType<typeof getDatabase>);
});
afterEach(() => db.close());

describe('定时任务存储', () => {
  it('新建后能读回，停用会清掉下次执行时间', () => {
    const task = saveTask({
      name: '日报',
      prompt: '整理今天的新闻',
      schedule: { kind: 'daily', time: '09:00' },
    });
    expect(listTasks()).toHaveLength(1);
    expect(task.nextRunAt).not.toBeNull();
    const stopped = setTaskEnabled(task.id, false);
    expect(stopped.enabled).toBe(false);
    expect(stopped.nextRunAt).toBeNull();
  });

  it('一次任务跑完即停用并记下执行时间', () => {
    const at = new Date('2026-11-01T10:00:00.000Z');
    const task = saveTask({
      name: '一次性',
      prompt: '跑一次',
      schedule: { kind: 'once', at: at.toISOString() },
    });
    finishTaskRun(task.id, { at, error: null });
    const saved = listTasks()[0]!;
    expect(saved.enabled).toBe(false);
    expect(saved.nextRunAt).toBeNull();
    expect(saved.lastRunAt).toBe(at.toISOString());
  });

  it('失败原因记在任务上，下次执行时间照旧排', () => {
    const task = saveTask({
      name: '日报',
      prompt: '整理今天的新闻',
      schedule: { kind: 'daily', time: '09:00' },
    });
    finishTaskRun(task.id, { at: new Date(), error: '请先在设置中配置模型服务' });
    const saved = listTasks()[0]!;
    expect(saved.lastError).toBe('请先在设置中配置模型服务');
    expect(saved.nextRunAt).not.toBeNull();
  });

  it('坏掉的 JSON 当作没有任务，删除后不再出现在列表里', () => {
    db.prepare('INSERT INTO workspace_settings VALUES (?, ?)').run('scheduled-tasks', '{不是 JSON');
    expect(listTasks()).toEqual([]);
    const task = saveTask({
      name: '日报',
      prompt: '整理新闻',
      schedule: { kind: 'daily', time: '09:00' },
    });
    removeTask(task.id);
    expect(listTasks()).toEqual([]);
  });
});

describe('定时任务：重命名、运行记录与去重', () => {
  it('重命名只改名字，调度与提示词不动', () => {
    const task = saveTask({
      name: '旧名',
      prompt: '看日志',
      schedule: { kind: 'daily', time: '08:30' },
    });
    const renamed = renameTask(task.id, '  新名  ');
    expect(renamed.name).toBe('新名');
    expect(renamed.prompt).toBe(task.prompt);
    expect(renamed.schedule).toEqual(task.schedule);
    expect(renamed.nextRunAt).toBe(task.nextRunAt);
    expect(listTasks()[0]?.name).toBe('新名');
  });

  it('运行记录新的在前，最多留 5 条，并记住会话 id', () => {
    const task = saveTask({
      name: '日报',
      prompt: '整理今天的新闻',
      schedule: { kind: 'interval', every: 30, unit: 'minute' },
    });
    for (let i = 0; i < 7; i += 1) {
      finishTaskRun(task.id, {
        at: new Date(2026, 0, 1, 10, i),
        error: i % 2 === 0 ? null : '模型挂了',
        sessionId: 's' + i,
      });
    }
    const saved = listTasks()[0]!;
    expect(saved.runs).toHaveLength(5);
    expect(saved.runs[0]?.sessionId).toBe('s6');
    expect(saved.runs[0]?.ok).toBe(true);
    expect(saved.runs[1]?.ok).toBe(false);
    expect(saved.lastSessionId).toBe('s6');
  });

  it('库里出现重复 id 时只留一条（界面会画成两张一样的卡片）', () => {
    const task = saveTask({
      name: '重复',
      prompt: '跑一下',
      schedule: { kind: 'daily', time: '07:00' },
    });
    const duplicated = [task, { ...task, name: '后写的那条' }];
    db.prepare('INSERT OR REPLACE INTO workspace_settings VALUES (?, ?)').run(
      'scheduled-tasks',
      JSON.stringify(duplicated),
    );
    const tasks = listTasks();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.name).toBe('后写的那条');
  });
});
