// 后台命令任务中心：轮询的退避与上限，以及「已关闭 / 不可用就停止轮询」的判定。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RemoteChannelState, RemoteTask } from '../../../shared/remotes';

const mocks = vi.hoisted(() => ({
  listTasks: vi.fn(async (): Promise<RemoteTask[]> => []),
  listeners: new Set<(states: RemoteChannelState[]) => void>(),
}));

vi.mock('../helper', () => ({
  helperSession: () => ({ listTasks: mocks.listTasks }),
  HelperUnavailableError: class HelperUnavailableError extends Error {
    constructor(
      readonly destination: string,
      readonly reason: string,
    ) {
      super(`远端 ${destination} 不可用：${reason}`);
    }
  },
  onHelperState: (listener: (states: RemoteChannelState[]) => void) => {
    mocks.listeners.add(listener);
    return () => mocks.listeners.delete(listener);
  },
}));

import { HelperUnavailableError } from '../helper';
import {
  closeRemoteTask,
  noteRemoteTaskStarted,
  pollDelay,
  POLL_MAX_MS,
  POLL_MIN_MS,
  remoteTasks,
  shouldPoll,
  stopRemoteTasks,
} from '../tasks';

const target = { host: 'user@10.0.0.5', port: null, keyPath: null };
const running = (id: string): RemoteTask => ({
  id,
  command: 'make',
  cwd: '/p',
  pid: 1,
  state: 'running',
  exitCode: 0,
  startedAt: 0,
  durationMs: 0,
  output: 0,
});

beforeEach(() => {
  vi.useFakeTimers();
  mocks.listTasks.mockReset();
  mocks.listTasks.mockResolvedValue([]);
});
afterEach(() => {
  stopRemoteTasks(target);
  vi.useRealTimers();
});

describe('轮询的退避与停止条件', () => {
  it('连着问不到就翻倍，封顶 30 秒', () => {
    expect(pollDelay(0)).toBe(POLL_MIN_MS);
    expect(pollDelay(1)).toBe(POLL_MIN_MS * 2);
    expect(pollDelay(2)).toBe(POLL_MIN_MS * 4);
    expect(pollDelay(20)).toBe(POLL_MAX_MS);
    expect(POLL_MAX_MS).toBe(30_000);
  });

  it('没有在盯的命令、停了、或远端不可用：都不再发请求', () => {
    expect(shouldPoll({ tracked: 1, stopped: false, unavailable: false })).toBe(true);
    expect(shouldPoll({ tracked: 0, stopped: false, unavailable: false })).toBe(false);
    expect(shouldPoll({ tracked: 1, stopped: true, unavailable: false })).toBe(false);
    expect(shouldPoll({ tracked: 1, stopped: false, unavailable: true })).toBe(false);
  });
});

describe('任务中心', () => {
  it('命令自己结束了就立刻清掉；没有在盯的命令就不再问远端', async () => {
    mocks.listTasks.mockResolvedValue([running('t1')]);
    noteRemoteTaskStarted(target, 't1');
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.listTasks).toHaveBeenCalledTimes(1);
    expect(await remoteTasks(target)).toHaveLength(1);

    mocks.listTasks.mockResolvedValue([]);
    await vi.advanceTimersByTimeAsync(POLL_MIN_MS);
    expect(await remoteTasks(target)).toEqual([]);

    const calls = mocks.listTasks.mock.calls.length;
    await vi.advanceTimersByTimeAsync(POLL_MAX_MS * 3);
    expect(mocks.listTasks).toHaveBeenCalledTimes(calls);
  });

  it('手动关掉的命令不再问远端它还在不在', async () => {
    mocks.listTasks.mockResolvedValue([running('t1'), running('t2')]);
    noteRemoteTaskStarted(target, 't1');
    await vi.advanceTimersByTimeAsync(0);
    expect(await remoteTasks(target)).toHaveLength(2);

    closeRemoteTask(target, 't2');
    expect((await remoteTasks(target)).map((task) => task.id)).toEqual(['t1']);

    // 远端还报着 t2（取消是异步生效的）：它也不该再被收进来。
    await vi.advanceTimersByTimeAsync(POLL_MIN_MS);
    expect((await remoteTasks(target)).map((task) => task.id)).toEqual(['t1']);
  });

  it('远端不可用：一个请求都不再发；通道恢复后接着问', async () => {
    mocks.listTasks.mockRejectedValue(new HelperUnavailableError(target.host, '隧道断了'));
    noteRemoteTaskStarted(target, 't1');
    await vi.advanceTimersByTimeAsync(0);
    const calls = mocks.listTasks.mock.calls.length;
    await vi.advanceTimersByTimeAsync(POLL_MAX_MS * 3);
    expect(mocks.listTasks).toHaveBeenCalledTimes(calls);

    mocks.listTasks.mockResolvedValue([running('t1')]);
    for (const listener of mocks.listeners)
      listener([{ destination: target.host, state: 'ready', reason: '', since: Date.now() }]);
    await vi.advanceTimersByTimeAsync(0);
    expect((await remoteTasks(target)).map((task) => task.id)).toEqual(['t1']);
  });
});
