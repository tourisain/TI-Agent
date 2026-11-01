import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { runMigrations } from '..';
import { v7tov8 } from '../v7tov8';

// 明文「加密」：v7→v8 不碰凭据文件，这里只是满足接口。
const seal = {
  encrypt: (text: string) => Buffer.from(text),
  decrypt: (data: Buffer) => data.toString(),
};

let userData: string;
const dbPath = () => join(userData, 'ti-agent.db');

/** 造一个 v7 数据库：带全部死表与 source_id 列。 */
function v7Database() {
  const db = new Database(dbPath());
  db.exec(`CREATE TABLE remotes (id TEXT PRIMARY KEY, label TEXT NOT NULL, host TEXT NOT NULL)`);
  db.exec(`CREATE TABLE workspace_entries (
    id TEXT PRIMARY KEY,
    parent_id TEXT REFERENCES workspace_entries(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    source_id TEXT,
    local_path TEXT,
    remote_id TEXT REFERENCES remotes(id) ON DELETE RESTRICT,
    updated_at TEXT NOT NULL
  )`);
  db.exec(`CREATE INDEX workspace_parent ON workspace_entries(parent_id)`);
  for (const table of [
    'canvas_courses',
    'canvas_sources',
    'mail_accounts',
    'mail_folders',
    'mail_messages',
    'shuiyuan_topics',
    'notifications',
    'notification_refreshes',
  ])
    db.exec(`CREATE TABLE ${table} (id TEXT PRIMARY KEY)`);
  db.prepare(
    "INSERT INTO workspace_entries VALUES ('e1', NULL, '课件', 'file', 'file:1', 'C:/a.md', NULL, 'now')",
  ).run();
  db.prepare(
    "INSERT INTO workspace_entries VALUES ('e2', 'e1', '子目录', 'folder', NULL, 'C:/a/b', NULL, 'now')",
  ).run();
  db.pragma('user_version = 7');
  db.close();
}

const tablesOf = (db: Database.Database) =>
  db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .all()
    .map((row) => (row as { name: string }).name)
    .sort();

beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'tiAgent-migrate-v8-'));
});
afterEach(() => rmSync(userData, { recursive: true, force: true }));

it('v7→v8：删掉功能下线的死表与 source_id 列，工作区数据保留', () => {
  v7Database();
  expect(runMigrations({ userData, seal }, 8)).toBe(1);

  const db = new Database(dbPath());
  expect(db.pragma('user_version', { simple: true })).toBe(8);
  const tables = tablesOf(db);
  for (const dead of [
    'canvas_courses',
    'canvas_sources',
    'mail_accounts',
    'mail_folders',
    'mail_messages',
    'shuiyuan_topics',
    'notifications',
    'notification_refreshes',
  ])
    expect(tables).not.toContain(dead);

  const columns = (
    db.prepare('PRAGMA table_info(workspace_entries)').all() as { name: string }[]
  ).map((column) => column.name);
  expect(columns).not.toContain('source_id');
  expect(columns).toEqual([
    'id',
    'parent_id',
    'name',
    'kind',
    'local_path',
    'remote_id',
    'updated_at',
  ]);
  // 数据一行不少地搬过来了。
  expect(
    db.prepare('SELECT id, name, kind, local_path FROM workspace_entries ORDER BY id').all(),
  ).toEqual([
    { id: 'e1', name: '课件', kind: 'file', local_path: 'C:/a.md' },
    { id: 'e2', name: '子目录', kind: 'folder', local_path: 'C:/a/b' },
  ]);
  db.close();
});

it('v7→v8：父级索引仍在', () => {
  v7Database();
  runMigrations({ userData, seal }, 8);
  const db = new Database(dbPath());
  const indexes = db
    .prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='workspace_entries'")
    .all()
    .map((row) => (row as { name: string }).name);
  expect(indexes).toContain('workspace_parent');
  db.close();
});

it('v7→v8：表与列本来就不存在时照样能跑（早期版本的数据目录）', () => {
  const db = new Database(dbPath());
  db.exec(`CREATE TABLE workspace_entries (
    id TEXT PRIMARY KEY,
    parent_id TEXT,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    local_path TEXT,
    remote_id TEXT,
    updated_at TEXT NOT NULL
  )`);
  db.pragma('user_version = 7');
  db.close();

  expect(() => runMigrations({ userData, seal }, 8)).not.toThrow();
  const after = new Database(dbPath());
  expect(after.pragma('user_version', { simple: true })).toBe(8);
  after.close();
});

it('v7→v8：没有 remotes 表时不建指向它的外键', () => {
  const db = new Database(dbPath());
  db.exec(`CREATE TABLE workspace_entries (
    id TEXT PRIMARY KEY,
    parent_id TEXT,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    source_id TEXT,
    local_path TEXT,
    remote_id TEXT,
    updated_at TEXT NOT NULL
  )`);
  db.pragma('user_version = 7');
  db.close();

  expect(() => runMigrations({ userData, seal }, 8)).not.toThrow();
  const after = new Database(dbPath());
  const columns = (
    after.prepare('PRAGMA table_info(workspace_entries)').all() as { name: string }[]
  ).map((column) => column.name);
  expect(columns).not.toContain('source_id');
  after.close();
});

it('v7→v8 直接调用可重复执行', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE workspace_entries (
    id TEXT PRIMARY KEY, parent_id TEXT, name TEXT NOT NULL, kind TEXT NOT NULL,
    source_id TEXT, local_path TEXT, remote_id TEXT, updated_at TEXT NOT NULL
  )`);
  expect(() => {
    v7tov8(db);
    v7tov8(db);
  }).not.toThrow();
  db.close();
});
