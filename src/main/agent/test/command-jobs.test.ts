// 长命令转后台：交接、任务表、完成唤醒。纯逻辑，不需要真的跑进程。
import { beforeEach, describe, expect, it } from 'vitest';
import { setWakeupHandler } from '../wakeup';
import {
  COMMAND_HARD_LIMIT_SECONDS,
  createCommandJobsTool,
  describeDuration,
  detachNotice,
  runWithHandoff,
} from '../command-jobs';

interface Woken {
  sessionId: string;
  text: string;
}

const wakes: Woken[] = [];

beforeEach(() => {
  wakes.length = 0;
  setWakeupHandler(async (sessionId, message) => {
    const first = message.content[0];
    wakes.push({ sessionId, text: first && first.type === 'text' ? first.text : '' });
  });
});

/** 等到下一个宏任务：唤醒是 fire-and-forget，要给它一次机会跑完。 */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** 直接跑工具：内核会补几个上下文参数，这里只关心 action 与 id。 */
async function runJobTool(sessionId: string, params: { action: string; id?: number }) {
  const tool = createCommandJobsTool(sessionId) as unknown as {
    execute: (
      id: string,
      args: { action: string; id?: number },
    ) => Promise<{ content: { text: string }[] }>;
  };
  const result = await tool.execute('call', params);
  return JSON.parse(result.content[0]!.text);
}

describe('describeDuration', () => {
  it('不到一分钟按秒算，最少 1 秒', () => {
    expect(describeDuration(900)).toBe('1 秒');
    expect(describeDuration(45_000)).toBe('45 秒');
  });

  it('超过一分钟按分算，整分钟不带秒', () => {
    expect(describeDuration(130_000)).toBe('2 分 10 秒');
    expect(describeDuration(120_000)).toBe('2 分钟');
  });
});

describe('detachNotice', () => {
  it('说明退出码不再代表命令，并给出任务号与后续办法', () => {
    const text = detachNotice(7, 120);
    expect(text).toContain('#7');
    expect(text).toContain('120 秒');
    expect(text).toContain('退出码不再代表它');
    expect(text).toContain('command_jobs');
  });
});

describe('runWithHandoff', () => {
  it('前台就能跑完的命令照原样返回，不建任务也不唤醒', async () => {
    const result = await runWithHandoff({
      sessionId: 's-foreground',
      command: 'echo hi',
      cwd: '/tmp',
      timeoutSeconds: 1,
      forward: () => {},
      exec: async ({ onData }) => {
        onData(Buffer.from('hi\n', 'utf8'));
        return { exitCode: 3 };
      },
    });
    expect(result.exitCode).toBe(3);
    expect(result.jobId).toBeUndefined();
    expect(wakes).toHaveLength(0);
  });

  it('超时就转后台：给任务号与说明，前台收到过的那段输出不丢', async () => {
    let finish!: (value: { exitCode: number | null }) => void;
    const forwarded: string[] = [];
    const done = runWithHandoff({
      sessionId: 's-detach',
      command: 'npm run build',
      cwd: '/tmp',
      timeoutSeconds: 0.05,
      forward: (data) => forwarded.push(data.toString('utf8')),
      exec: ({ onData }) => {
        onData(Buffer.from('编译中\n', 'utf8'));
        return new Promise((resolve) => (finish = resolve));
      },
    });
    const result = await done;
    expect(result.exitCode).toBe(0);
    expect(result.jobId).toBeTypeOf('number');
    expect(forwarded.join('')).toContain('编译中');
    expect(forwarded.join('')).toContain('已转后台');

    // 任务表里能看到它，并且继承前台期间已经收下的输出。
    const seen = await runJobTool('s-detach', { action: 'output', id: result.jobId! });
    expect(seen.status).toBe('running');
    expect(seen.outputTail).toContain('编译中');

    // 结束之后唤醒一次，带退出码与输出尾巴。
    finish({ exitCode: 0 });
    await tick();
    expect(wakes).toHaveLength(1);
    expect(wakes[0]!.sessionId).toBe('s-detach');
    expect(wakes[0]!.text).toContain('已结束');
    expect(wakes[0]!.text).toContain('退出码 0');
  });

  it('停掉之后不再唤醒，状态落到 stopped', async () => {
    let fail!: (error: unknown) => void;
    let aborted = false;
    const result = await runWithHandoff({
      sessionId: 's-stop',
      command: 'sleep 999',
      cwd: '/tmp',
      timeoutSeconds: 0.05,
      forward: () => {},
      exec: ({ signal }) =>
        new Promise((_resolve, reject) => {
          fail = reject;
          signal.addEventListener('abort', () => (aborted = true), { once: true });
        }),
    });
    await runJobTool('s-stop', { action: 'stop', id: result.jobId! });
    expect(aborted).toBe(true);
    fail(new Error('aborted'));
    await tick();
    expect(wakes).toHaveLength(0);
    const seen = await runJobTool('s-stop', { action: 'output', id: result.jobId! });
    expect(seen.status).toBe('stopped');
  });

  it('任务表只认本会话的任务', async () => {
    await runWithHandoff({
      sessionId: 's-owner',
      command: 'long job',
      cwd: '/tmp',
      timeoutSeconds: 0.05,
      forward: () => {},
      exec: () => new Promise(() => {}),
    });
    const body = await runJobTool('s-stranger', { action: 'list' });
    expect(body.jobs).toHaveLength(0);
  });
});

describe('常量', () => {
  it('进程硬上限是一小时（转后台之后仍不能无限活着）', () => {
    expect(COMMAND_HARD_LIMIT_SECONDS).toBe(3600);
  });
});
