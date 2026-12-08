// 任务状态条：什么时候露脸（纯逻辑）；窗口行为不在这层测。
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: {
    handle: () => undefined,
    on: () => undefined,
    removeHandler: () => undefined,
    removeAllListeners: () => undefined,
  },
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
}));

import { stripVisible } from '../task-strip';
import { currentTaskStatus, noteRunFinished, noteRunStarted } from '../task-status';

const status = (state: string) => ({ state, sessionId: null, detail: '', updatedAt: 0 }) as never;

describe('任务状态条', () => {
  it('跑着、在等人批、终态与卡住都露脸', () => {
    expect(stripVisible(status('running'))).toBe(true);
    expect(stripVisible(status('awaiting-approval'))).toBe(true);
    expect(stripVisible(status('done'))).toBe(true);
    expect(stripVisible(status('failed'))).toBe(true);
    expect(stripVisible(status('stale'))).toBe(true);
  });

  it('空闲时不占屏幕位置', () => {
    expect(stripVisible(status('idle'))).toBe(false);
  });

  it('画中画那段回复：跑完带上，超长截断，下一轮开始时清掉', () => {
    noteRunStarted('s1');
    expect(currentTaskStatus().reply).toBe('');
    noteRunFinished('s1', 'done', '任务完成', '回'.repeat(600));
    expect(currentTaskStatus().reply).toHaveLength(480);
    noteRunStarted('s1');
    expect(currentTaskStatus().reply).toBe('');
  });
});
