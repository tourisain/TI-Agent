import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn() },
}));
vi.mock('../../database', () => ({ getDatabase: vi.fn() }));
import { getDatabase } from '../../database';
import { finishTaskRun, listTasks, removeTask, saveTask, setTaskEnabled } from '../store';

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
