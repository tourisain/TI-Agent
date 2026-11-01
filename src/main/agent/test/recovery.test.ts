// 崩溃时的紧急保存：流式中的回复按节拍落盘，启动时捡回。
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ root: '' }));
vi.mock('electron', () => ({ app: { getPath: () => state.root } }));

import { clearRecovery, saveRecovery, takeRecoveredTexts } from '../recovery';

beforeEach(() => {
  state.root = mkdtempSync(join(tmpdir(), 'ti-recovery-'));
});

afterEach(() => {
  rmSync(state.root, { recursive: true, force: true });
});

describe('崩溃紧急保存', () => {
  it('按节拍写：刚写过的这一秒内不再写', () => {
    saveRecovery('s1', '第一段');
    expect(takeRecoveredTexts().get('s1')).toBe('第一段');
    // 第二次写被节流挡掉：文件里仍是第一段。
    saveRecovery('s1', '第二段');
    expect(takeRecoveredTexts().get('s1')).toBe('第一段');
  });

  it('捡回时不删文件：用户还没看到就再崩一次，文字还在', () => {
    saveRecovery('s2', '没写完的回复');
    expect(takeRecoveredTexts().get('s2')).toBe('没写完的回复');
    expect(takeRecoveredTexts().get('s2')).toBe('没写完的回复');
  });

  it('这一轮正常结束就把草稿清掉', () => {
    saveRecovery('s3', '写了一半');
    clearRecovery('s3');
    expect(takeRecoveredTexts().size).toBe(0);
  });

  it('空白文本不算产出', () => {
    saveRecovery('s4', '   ');
    expect(takeRecoveredTexts().size).toBe(0);
    expect(existsSync(join(state.root, 'recovery'))).toBe(false);
  });
});
