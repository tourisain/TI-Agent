// 任务状态：运行、心跳、等待审批、终态与「状态未更新」。
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { handle: () => undefined } }));
vi.mock('../../notifications/system', () => ({ systemNotifyToast: vi.fn() }));

import {
  currentTaskStatus,
  noteApprovalPending,
  noteApprovalResolved,
  noteRunFinished,
  noteRunProgress,
  noteRunStarted,
  onTaskStatus,
  startTaskStatusWatch,
  taskStateLabel,
} from '../task-status';

describe('任务状态', () => {
  beforeEach(() => {
    // 模块状态跨用例是共用的：每个用例先归零（没有在跑、没有审批挂着）。
    noteRunFinished('reset', 'idle', '');
  });

  it('一轮开始进入运行中，终态留下结果', () => {
    noteRunStarted('s1');
    expect(currentTaskStatus()).toMatchObject({ state: 'running', sessionId: 's1' });
    noteRunFinished('s1', 'done', '任务完成');
    expect(currentTaskStatus()).toMatchObject({ state: 'done' });
    noteRunFinished('s1', 'failed', '任务失败');
    expect(currentTaskStatus()).toMatchObject({ state: 'failed' });
  });

  it('有审批挂起时单独标出来，答完回到运行中', () => {
    noteRunStarted('s1');
    noteApprovalPending('s1', '要执行一条命令');
    expect(currentTaskStatus()).toMatchObject({ state: 'awaiting-approval', sessionId: 's1' });
    noteApprovalResolved();
    expect(currentTaskStatus().state).toBe('running');
  });

  it('没有在跑时答完审批就闲下来', () => {
    noteApprovalPending('s2', '要执行一条命令');
    noteApprovalResolved();
    expect(currentTaskStatus().state).toBe('idle');
  });

  it('心跳断了：状态未更新', () => {
    vi.useFakeTimers();
    try {
      startTaskStatusWatch();
      noteRunStarted('s1');
      vi.advanceTimersByTime(300_000);
      expect(currentTaskStatus().state).toBe('stale');
      // 有新进展就回到运行中。
      noteRunProgress();
      expect(currentTaskStatus().state).toBe('running');
    } finally {
      vi.useRealTimers();
    }
  });

  it('状态变化会通知订阅者', () => {
    const seen: string[] = [];
    const off = onTaskStatus((status) => seen.push(status.state));
    noteRunStarted('s1');
    noteRunFinished('s1', 'done', '任务完成');
    off();
    noteRunStarted('s2');
    expect(seen).toEqual(['running', 'done']);
  });

  it('每种状态都有说法（空闲没有）', () => {
    expect(taskStateLabel('running')).toBe('运行中');
    expect(taskStateLabel('awaiting-approval')).toBe('等待你的确认');
    expect(taskStateLabel('done')).toBe('已完成');
    expect(taskStateLabel('failed')).toBe('失败');
    expect(taskStateLabel('stale')).toBe('状态未更新');
    expect(taskStateLabel('idle')).toBe('');
  });
});
