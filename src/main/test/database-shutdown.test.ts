// 退出流程关掉库之后，仍在飞的异步收尾不能再新开一个没人关的句柄。
import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const state = vi.hoisted(() => ({ root: '' }));
vi.mock('electron', () => ({ app: { getPath: () => state.root } }));
import { closeDatabase, getDatabase } from '../database';

describe('数据库关闭', () => {
  it('退出时关掉的库不再重开；备份那种关了还要能再开', () => {
    state.root = mkdtempSync(join(tmpdir(), 'tiAgent-db-shutdown-'));
    getDatabase();
    // 备份会在复制文件前关库、之后再打开：不带 forShutdown 时必须照旧能重开。
    closeDatabase();
    expect(getDatabase().pragma('user_version', { simple: true })).toBeGreaterThan(0);
    closeDatabase({ forShutdown: true });
    expect(() => getDatabase()).toThrow('数据库已关闭');
    rmSync(state.root, { recursive: true, force: true });
  });
});
