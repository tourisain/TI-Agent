// 定时任务调度：到点就跑一轮，跑着的时候不重复触发。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskItem } from '../../../shared/api';

const state = vi.hoisted(() => ({
  tasks: [] as TaskItem[],
  asked: [] as string[],
  finished: [] as { id: string; error: string | null }[],
}));

/** askSession 挂住时用来验证「执行中不重复触发」。 */
let release: (() => void) | undefined;

vi.mock('../../agent/session', () => ({
  newScheduledSession: (projectId: string | null) => ({
    sessionId: `session-${state.asked.length + 1}`,
    projectId,
  }),
  askSession: async (id: string) => {
    state.asked.push(id);
    await new Promise<void>((resolve) => {
      release = resolve;
    });
  },
}));
vi.mock('../store', () => ({
  listTasks: () => state.tasks,
  finishTaskRun: (id: string, result: { at: Date; error: string | null }) => {
    state.finished.push({ id, error: result.error });
  },
}));

import { startTaskScheduler, stopTaskScheduler } from '../scheduler';

function task(patch: Partial<TaskItem>): TaskItem {
  return {
    id: 't1',
    name: '日报',
    prompt: '整理今天的新闻',
    schedule: { kind: 'daily', time: '09:00' },
    enabled: true,
    projectId: null,
    lastRunAt: null,
    nextRunAt: null,
    lastError: null,
    lastSessionId: null,
    runs: [],
    ...patch,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  state.tasks = [];
  state.asked = [];
  state.finished = [];
  release = undefined;
});

afterEach(() => {
  stopTaskScheduler();
  vi.useRealTimers();
});

describe('定时任务调度', () => {
  it('到点的任务建一条会话执行，执行中不重复触发', async () => {
    state.tasks = [task({ nextRunAt: new Date(Date.now() - 1000).toISOString() })];
    startTaskScheduler();
    expect(state.asked).toEqual(['session-1']);
    // 这一轮还跑着：再扫两轮也不该重复触发。
    await vi.advanceTimersByTimeAsync(60_000);
    expect(state.asked).toEqual(['session-1']);
    release?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(state.finished).toEqual([{ id: 't1', error: null }]);
  });

  it('没到点与停用的任务不执行', async () => {
    state.tasks = [
      task({ id: 'a', enabled: false, nextRunAt: new Date(Date.now() - 1000).toISOString() }),
      task({ id: 'b', enabled: true, nextRunAt: new Date(Date.now() + 60_000).toISOString() }),
    ];
    startTaskScheduler();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(state.asked).toEqual([]);
  });
});
