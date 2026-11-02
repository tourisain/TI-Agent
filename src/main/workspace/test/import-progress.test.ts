// 导入本地文件：按文件推进度；中途取消会把已导入的文件回滚（不留半截状态）。
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const state = vi.hoisted(() => ({ root: '' }));
vi.mock('electron', () => ({ app: { getPath: () => state.root } }));
vi.mock('../../database', () => ({ getDatabase: vi.fn() }));

import { getDatabase } from '../../database';
import { importWorkspaceFiles } from '../api';

let db: Database.Database;

beforeEach(() => {
  state.root = mkdtempSync(join(tmpdir(), 'ti-agent-import-'));
  db = new Database(':memory:');
  db.exec(`
    CREATE TABLE workspace_entries (
      id TEXT PRIMARY KEY, parent_id TEXT REFERENCES workspace_entries(id) ON DELETE CASCADE,
      name TEXT NOT NULL, kind TEXT NOT NULL, local_path TEXT, remote_id TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  vi.mocked(getDatabase).mockReturnValue(db as never);
});

afterEach(() => rmSync(state.root, { recursive: true, force: true }));

/** 待导入的源文件。 */
function source(name: string): string {
  const path = join(state.root, 'src', name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, name);
  return path;
}

/** 资料树根目录（存储目录未自定义时为 <root>/TI Agent/workspace）。 */
const workspaceRoot = () => join(state.root, 'TI Agent', 'workspace');

describe('导入本地文件', () => {
  it('每导入一个文件推一次进度', async () => {
    const seen: { done: number; total: number; name: string }[] = [];
    const imported = await importWorkspaceFiles(null, [source('a.txt'), source('b.txt')], {
      onProgress: (progress) => seen.push(progress),
    });
    expect(imported).toHaveLength(2);
    expect(seen).toEqual([
      { done: 1, total: 2, name: 'a.txt' },
      { done: 2, total: 2, name: 'b.txt' },
    ]);
    expect(existsSync(join(workspaceRoot(), 'a.txt'))).toBe(true);
  });

  it('中途取消：已导入的文件回滚，一个都不留下', async () => {
    const seen: number[] = [];
    const imported = await importWorkspaceFiles(null, [source('a.txt'), source('b.txt')], {
      onProgress: (progress) => seen.push(progress.done),
      // 第一个文件导完就取消。
      cancelled: () => seen.length > 0,
    });
    expect(imported).toEqual([]);
    expect(seen).toEqual([1]);
    // 第一个文件被回滚了：目录里没有它。
    expect(existsSync(join(workspaceRoot(), 'a.txt'))).toBe(false);
  });
});
