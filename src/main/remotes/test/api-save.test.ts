// 保存连接即预热 helper：向导与设置页都走 saveRemote，不该等用户打开项目才开始连。
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  db: null as Database.Database | null,
  warm: vi.fn(),
  close: vi.fn(),
}));
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), getPath: () => process.cwd() },
  shell: { openPath: vi.fn() },
}));
vi.mock('../../database', () => ({ getDatabase: () => state.db }));
vi.mock('../helper', () => ({
  prepareHelper: vi.fn(),
  warmRemote: state.warm,
  closeHelper: state.close,
}));
vi.mock('../operations', () => ({ locateRemote: vi.fn(), makeRemoteDirectory: vi.fn() }));

import { saveRemote } from '../api';

beforeEach(() => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE remotes (id TEXT PRIMARY KEY, label TEXT NOT NULL, host TEXT NOT NULL,
    port INTEGER, key_path TEXT, created_at TEXT NOT NULL);`);
  state.db = db;
  state.warm.mockReset();
  state.close.mockReset();
});

afterEach(() => {
  state.db?.close();
  state.db = null;
});

describe('保存连接后自动连接', () => {
  it('新建连接：保存完立刻按这个目的地预热通道', () => {
    const connection = saveRemote({ host: 'root@10.0.0.5', port: 2222, keyPath: null });
    expect(connection.label).toBe('root@10.0.0.5');
    expect(state.warm).toHaveBeenCalledWith({ host: 'root@10.0.0.5', port: 2222, keyPath: null });
  });

  it('改了目的地：放掉旧通道，按新目的地预热', () => {
    const connection = saveRemote({ host: 'root@10.0.0.5' });
    state.warm.mockClear();
    saveRemote({ id: connection.id, host: 'root@10.0.0.6' });
    expect(state.close).toHaveBeenCalledWith({ host: 'root@10.0.0.5', port: null, keyPath: null });
    expect(state.warm).toHaveBeenCalledWith({ host: 'root@10.0.0.6', port: null, keyPath: null });
  });

  it('只改名字：不换通道，预热照旧（已经连着就是空操作）', () => {
    const connection = saveRemote({ host: 'root@10.0.0.5' });
    state.close.mockClear();
    state.warm.mockClear();
    saveRemote({ id: connection.id, host: 'root@10.0.0.5', label: 'gpu-box' });
    expect(state.close).not.toHaveBeenCalled();
    expect(state.warm).toHaveBeenCalledTimes(1);
  });
});
