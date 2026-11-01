import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let database: DatabaseSync;

vi.mock('../../todo', () => ({ getTodoState: vi.fn(() => ({ items: [] })) }));
vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../database', () => ({ getDatabase: () => database }));
vi.mock('../../ipc', () => ({ checkWorkspaceSender: vi.fn() }));

import { queryGlobalSearch } from '..';

function insert(sql: string, ...values: SQLInputValue[]) {
  database.prepare(sql).run(...values);
}

beforeEach(() => {
  database = new DatabaseSync(':memory:');
  // 影子 schema 必须与 database.ts 的 schema 对齐：列写错会让「代码引用不存在的列」
  // 这类缺陷静默通过（曾经如此：sessions 少了 messages 列时这里补过一列）。
  database.exec(`
    CREATE TABLE workspace_entries (id TEXT PRIMARY KEY, name TEXT, kind TEXT, updated_at TEXT);
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      project_id TEXT REFERENCES workspace_entries(id) ON DELETE SET NULL,
      file TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '新对话',
      message_count INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
});

describe('global search', () => {
  it('matches literal LIKE characters instead of treating them as wildcards', () => {
    insert(
      'INSERT INTO workspace_entries VALUES (?, ?, ?, ?)',
      'project-literal',
      '100%_! exact',
      'project',
      '2026-09-16T12:00:00.000Z',
    );
    insert(
      'INSERT INTO workspace_entries VALUES (?, ?, ?, ?)',
      'project-other',
      '100xx exact',
      'project',
      '2026-09-16T11:00:00.000Z',
    );

    expect(queryGlobalSearch('100%_! exact').filter((item) => item.kind === 'project')).toEqual([
      expect.objectContaining({ id: 'project-literal' }),
    ]);
  });

  it('searches chat titles and returns project identities', () => {
    insert(
      'INSERT INTO workspace_entries VALUES (?, ?, ?, ?)',
      'project-1',
      '毕业设计',
      'project',
      '2026-09-16T12:00:00.000Z',
    );
    insert(
      'INSERT INTO sessions (id, project_id, file, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      'chat-content',
      'project-1',
      'sessions/chat-content.jsonl',
      '资料讨论',
      '2026-09-16T12:00:00.000Z',
      '2026-09-16T12:00:00.000Z',
    );
    insert(
      'INSERT INTO sessions (id, project_id, file, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      'chat-tools',
      null,
      'sessions/chat-tools.jsonl',
      '工具结果',
      '2026-09-16T11:00:00.000Z',
      '2026-09-16T11:00:00.000Z',
    );

    expect(queryGlobalSearch('资料讨论')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'chat',
          id: 'chat-content',
          subtitle: '毕业设计',
          target: { page: 'chat', projectId: 'project-1', sessionId: 'chat-content' },
        }),
      ]),
    );
    // 通用会话（project_id NULL）深链回到首页。
    expect(queryGlobalSearch('工具结果')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'chat',
          id: 'chat-tools',
          subtitle: '首页',
          target: { page: 'chat', projectId: null, sessionId: 'chat-tools' },
        }),
      ]),
    );
    // 正文在 Pi 的 JSONL 会话文件里，sessions 表不存消息，因此正文不参与匹配。
    expect(queryGlobalSearch('散热方案').filter((item) => item.kind === 'chat')).toHaveLength(0);
  });

  it('caps each result category at ten records', () => {
    for (let index = 0; index < 11; index += 1)
      insert(
        'INSERT INTO workspace_entries VALUES (?, ?, ?, ?)',
        `project-${index}`,
        '同名项目',
        'project',
        `2026-09-16T12:00:${String(index).padStart(2, '0')}.000Z`,
      );

    expect(queryGlobalSearch('同名项目').filter((item) => item.kind === 'project')).toHaveLength(
      10,
    );
  });
});
