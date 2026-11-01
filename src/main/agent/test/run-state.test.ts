// 运行状态落盘：一轮开始写下标记、结束清掉，崩溃留下的标记下次启动收走。
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ root: '' }));
vi.mock('electron', () => ({ app: { getPath: () => state.root } }));

import { markRunFinished, markRunStarted, takeInterruptedSessions } from '../run-state';

beforeEach(() => {
  state.root = mkdtempSync(join(tmpdir(), 'ti-run-state-'));
});

afterEach(() => {
  rmSync(state.root, { recursive: true, force: true });
});

describe('运行状态落盘', () => {
  it('一轮开始写下标记，结束清掉', () => {
    markRunStarted('s1');
    expect(existsSync(join(state.root, 'runs', 's1.json'))).toBe(true);
    markRunFinished('s1');
    expect(existsSync(join(state.root, 'runs', 's1.json'))).toBe(false);
  });

  it('启动时收走上次留下的标记，收过就没了', () => {
    mkdirSync(join(state.root, 'runs'), { recursive: true });
    writeFileSync(join(state.root, 'runs', 's1.json'), '{}');
    writeFileSync(join(state.root, 'runs', 's2.json'), '{}');
    expect(takeInterruptedSessions().sort()).toEqual(['s1', 's2']);
    expect(takeInterruptedSessions()).toEqual([]);
  });

  it('没有标记目录时返回空', () => {
    expect(takeInterruptedSessions()).toEqual([]);
  });

  it('中途没写完的临时文件不算中断', () => {
    mkdirSync(join(state.root, 'runs'), { recursive: true });
    writeFileSync(join(state.root, 'runs', 's1.json.tmp'), '{}');
    expect(takeInterruptedSessions()).toEqual([]);
  });
});
