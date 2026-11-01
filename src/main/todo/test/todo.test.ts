import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn() },
}));
vi.mock('../../database', () => ({ getDatabase: vi.fn() }));
vi.mock('../../ipc', () => ({ checkWorkspaceSender: vi.fn() }));
import { getDatabase } from '../../database';
import { getTodoState, markTodoRead, registerTodoIpc, removeTodo, saveTodo } from '..';

let db: DatabaseSync;
beforeEach(() => {
  vi.clearAllMocks();
  db = new DatabaseSync(':memory:');
  db.exec(
    'CREATE TABLE todo_items (id TEXT PRIMARY KEY, owner TEXT NOT NULL, data TEXT NOT NULL, read_at TEXT, notice_at TEXT); CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);',
  );
  vi.mocked(getDatabase).mockReturnValue({
    prepare: (sql: string) => db.prepare(sql),
    transaction: (fn: () => void) => () => {
      db.exec('BEGIN');
      try {
        fn();
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  } as unknown as ReturnType<typeof getDatabase>);
});
afterEach(() => db.close());

describe('个人待办', () => {
  it('可新建、编辑、完成、重开与删除', () => {
    const item = saveTodo({ title: '准备报告' }).items[0]!;
    expect(item.status).toBe('pending');
    saveTodo({ id: item.id, title: '准备报告', completed: true });
    expect(getTodoState().items[0]!.status).toBe('completed');
    saveTodo({ id: item.id, title: '报告', notes: '补图', completed: false });
    expect(getTodoState().items[0]).toMatchObject({
      title: '报告',
      notes: '补图',
      status: 'pending',
    });
    removeTodo(item.id);
    expect(getTodoState().items).toHaveLength(0);
  });

  it('写入日历标记与颜色随待办保存，完成等局部更新不会丢失', () => {
    const item = saveTodo({
      title: '准备报告',
      dueAt: '2026-09-22T10:00:00.000Z',
      calendar: true,
      color: 'rose',
    }).items[0]!;
    expect(item).toMatchObject({ calendar: true, color: 'rose' });
    saveTodo({ id: item.id, title: '准备报告', completed: true });
    expect(getTodoState().items[0]).toMatchObject({
      calendar: true,
      color: 'rose',
      status: 'completed',
    });
    expect(() => saveTodo({ title: '非法颜色', color: 'nope' })).toThrow();
  });

  it('已读与完成状态互相独立', () => {
    const item = saveTodo({ title: '准备报告' }).items[0]!;
    markTodoRead(item.id);
    expect(getTodoState().items[0]!.readAt).not.toBeNull();
    expect(getTodoState().items[0]!.status).toBe('pending');
  });

  it('只读本地主人的待办', () => {
    db.prepare("INSERT INTO todo_items VALUES ('other', 'someone-else', ?, NULL, NULL)").run(
      JSON.stringify({ id: 'other', title: '别人的待办', status: 'pending' }),
    );
    expect(getTodoState().items).toHaveLength(0);
  });

  it('启动时清掉 Canvas 时代的作业待办（owner 不是 local 的那些行）', () => {
    db.prepare("INSERT INTO todo_items VALUES ('canvas-1', 'someone-else', ?, NULL, NULL)").run(
      JSON.stringify({ id: 'canvas-1', title: '作业', status: 'submitted' }),
    );
    db.prepare("INSERT INTO todo_items VALUES ('local-1', 'local', ?, NULL, NULL)").run(
      JSON.stringify({ id: 'local-1', title: '自己的待办', status: 'pending' }),
    );
    registerTodoIpc();
    expect(getTodoState().items.map((item) => item.id)).toEqual(['local-1']);
  });
});
