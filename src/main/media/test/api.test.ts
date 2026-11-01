// 本地视频的主进程行为：按扩展名收集工作区里的视频、判定所属项目、拒绝越界路径。
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const state = vi.hoisted(() => ({ root: '' }));
vi.mock('electron', () => ({ app: { getPath: () => state.root }, shell: { openPath: vi.fn() } }));
vi.mock('../../database', () => ({ getDatabase: vi.fn() }));

import { getDatabase } from '../../database';
import { listMedia, resolveMediaPath } from '../api';

let db: Database.Database;
let storage: string;

function createDb(): Database.Database {
  const database = new Database(':memory:');
  database.exec(`
    CREATE TABLE workspace_entries (
      id TEXT PRIMARY KEY, parent_id TEXT, name TEXT NOT NULL, kind TEXT NOT NULL,
      local_path TEXT, remote_id TEXT, updated_at TEXT NOT NULL
    );
    CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  return database;
}

beforeEach(() => {
  state.root = mkdtempSync(join(tmpdir(), 'ti-videos-'));
  storage = join(state.root, 'TI Agent');
  db = createDb();
  vi.mocked(getDatabase).mockReturnValue(db);
  mkdirSync(join(storage, 'workspace', '项目A'), { recursive: true });
  mkdirSync(join(storage, 'workspace', 'node_modules'), { recursive: true });
});

afterEach(() => {
  db.close();
  rmSync(state.root, { recursive: true, force: true });
});

function writeVideo(path: string, mtime: number): void {
  writeFileSync(path, 'video');
  utimesSync(path, mtime, mtime);
}

describe('listMedia', () => {
  it('只收白名单里的视频，按修改时间倒序，并跳过 node_modules', async () => {
    writeVideo(join(storage, 'workspace', '项目A', '讲解.mp4'), 1_000_000);
    writeVideo(join(storage, 'workspace', '顶层.mp4'), 2_000_000);
    writeVideo(join(storage, 'workspace', 'node_modules', '依赖.mp4'), 3_000_000);
    writeFileSync(join(storage, 'workspace', '说明.txt'), 'text');

    const items = await listMedia();
    expect(items.map((item) => item.name)).toEqual(['顶层.mp4', '讲解.mp4']);
    expect(items[0]?.id).toBe('workspace/顶层.mp4');
    expect(items[0]?.path).toBe(join(storage, 'workspace', '顶层.mp4'));
    expect(items[0]?.projectId).toBeNull();
  });

  it('项目目录下的视频归属该项目', async () => {
    writeVideo(join(storage, 'workspace', '项目A', '讲解.mp4'), 1_000_000);
    db.prepare(
      `INSERT INTO workspace_entries (id, parent_id, name, kind, local_path, remote_id, updated_at)
       VALUES ('p1', NULL, '项目A', 'project', ?, NULL, ?)`,
    ).run(join(storage, 'workspace', '项目A'), new Date().toISOString());

    const items = await listMedia();
    expect(items).toHaveLength(1);
    expect(items[0]?.projectId).toBe('p1');
  });

  it('图片也收进来，并标出是视频还是图片', async () => {
    writeVideo(join(storage, 'workspace', '截图.png'), 1_000_000);
    writeVideo(join(storage, 'workspace', '讲解.mp4'), 2_000_000);
    writeVideo(join(storage, 'workspace', '图稿.webp'), 3_000_000);

    const items = await listMedia();
    expect(items.map((item) => [item.name, item.kind])).toEqual([
      ['图稿.webp', 'image'],
      ['讲解.mp4', 'video'],
      ['截图.png', 'image'],
    ]);
  });
});

describe('resolveMediaPath', () => {
  it('把工作区相对标识还原成磁盘路径', () => {
    const path = join(storage, 'workspace', '讲解.mp4');
    expect(resolveMediaPath('workspace/讲解.mp4')).toBe(path);
  });

  it('拒绝越出工作区与不是视频的标识', () => {
    expect(() => resolveMediaPath('../秘密.mp4')).toThrow();
    expect(() => resolveMediaPath('workspace/说明.txt')).toThrow();
    expect(() => resolveMediaPath('')).toThrow();
  });
});
