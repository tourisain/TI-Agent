// 会话生成的文件登记进资料页：只登记真实存在的文件，重复登记不新增行。
import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  db: null as Database.Database | null,
  root: '',
}));
vi.mock('electron', () => ({ app: { getPath: () => state.root } }));
vi.mock('../../database', () => ({ getDatabase: () => state.db }));

import { registerTurnFiles } from '../workspace-register';
import { captureDirectory, freezeTurnChanges } from '../changes';

interface EntryRow {
  id: string;
  parent_id: string | null;
  name: string;
  kind: string;
  local_path: string | null;
  remote_id: string | null;
  updated_at: string;
}

let cwd: string;
let sessionId: string;

beforeEach(() => {
  state.root = mkdtempSync(join(tmpdir(), 'tiAgent-register-'));
  state.db = new Database(':memory:');
  state.db.exec(`
    CREATE TABLE workspace_entries (id TEXT PRIMARY KEY, parent_id TEXT, name TEXT NOT NULL,
      kind TEXT NOT NULL, local_path TEXT, remote_id TEXT, updated_at TEXT NOT NULL);
  `);
  cwd = join(state.root, 'chat');
  mkdirSync(cwd);
  sessionId = randomUUID();
});
afterEach(() => {
  state.db?.close();
  rmSync(state.root, { recursive: true, force: true });
});

const rows = () =>
  state.db!.prepare('SELECT * FROM workspace_entries ORDER BY name').all() as EntryRow[];

it('新文件登记进资料页：条目带文件名、类型与绝对路径', async () => {
  writeFileSync(join(cwd, 'note.md'), '内容');
  await registerTurnFiles(cwd, ['note.md']);
  const [row] = rows();
  expect(row).toMatchObject({
    name: 'note.md',
    kind: 'file',
    local_path: resolve(cwd, 'note.md'),
    parent_id: null,
    remote_id: null,
  });
  expect(row!.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(Number.isNaN(Date.parse(row!.updated_at))).toBe(false);
});

it('同一文件登记两次只有一行，第二次只更新时间', async () => {
  writeFileSync(join(cwd, 'note.md'), '内容');
  await registerTurnFiles(cwd, ['note.md']);
  state.db!.prepare('UPDATE workspace_entries SET updated_at=?').run('2000-01-01T00:00:00.000Z');
  await registerTurnFiles(cwd, ['note.md']);
  const all = rows();
  expect(all).toHaveLength(1);
  expect(all[0]!.updated_at).not.toBe('2000-01-01T00:00:00.000Z');
});

it('登记不存在的路径不落库', async () => {
  await registerTurnFiles(cwd, ['missing.md']);
  expect(rows()).toEqual([]);
});

it('目录不登记', async () => {
  mkdirSync(join(cwd, 'folder'));
  await registerTurnFiles(cwd, ['folder']);
  expect(rows()).toEqual([]);
});

it('freezeTurnChanges 返回的变更路径里只有文件，不含目录', async () => {
  mkdirSync(join(cwd, 'sub'));
  writeFileSync(join(cwd, 'sub', 'inner.txt'), '旧');
  writeFileSync(join(cwd, 'a.txt'), '旧');
  const before = await captureDirectory(cwd);
  writeFileSync(join(cwd, 'a.txt'), '新');
  const turn = randomUUID();
  const changed = await freezeTurnChanges(
    sessionId,
    turn,
    cwd,
    new Date().toISOString(),
    'completed',
    before,
  );
  expect(changed).toEqual(['a.txt']);
  for (const path of changed) expect(statSync(resolve(cwd, path)).isFile()).toBe(true);
});
