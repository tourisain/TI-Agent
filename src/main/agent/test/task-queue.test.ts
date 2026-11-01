// 异步任务队列：并发上限、同键去重、错误隔离。
import { describe, expect, it } from 'vitest';
import { TaskQueue } from '../task-queue';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('TaskQueue', () => {
  it('并发不超过上限', async () => {
    const queue = new TaskQueue(2);
    let active = 0;
    let peak = 0;
    await Promise.all(
      Array.from({ length: 8 }, () =>
        queue.run(async () => {
          active += 1;
          peak = Math.max(peak, active);
          await sleep(10);
          active -= 1;
        }),
      ),
    );
    expect(peak).toBe(2);
    await queue.idle();
    expect(queue.runningCount).toBe(0);
    expect(queue.queued).toBe(0);
  });

  it('同一个键只跑一份，后来者拿同一份结果', async () => {
    const queue = new TaskQueue(4);
    let calls = 0;
    const job = async () => {
      calls += 1;
      await sleep(10);
      return 'done';
    };
    const [a, b] = await Promise.all([
      queue.run(job, { key: 'index:/repo' }),
      queue.run(job, { key: 'index:/repo' }),
    ]);
    expect(calls).toBe(1);
    expect(a).toBe('done');
    expect(b).toBe('done');
  });

  it('一个任务失败只影响自己，别的照常完成', async () => {
    const queue = new TaskQueue(2);
    const failed = queue.run(async () => {
      throw new Error('炸了');
    });
    const ok = queue.run(async () => 'ok');
    await expect(failed).rejects.toThrow('炸了');
    await expect(ok).resolves.toBe('ok');
  });

  it('失败的任务不留在去重表里，下次还能再排', async () => {
    const queue = new TaskQueue(1);
    await expect(
      queue.run(
        async () => {
          throw new Error('炸了');
        },
        { key: 'k' },
      ),
    ).rejects.toThrow();
    await expect(queue.run(async () => '再来', { key: 'k' })).resolves.toBe('再来');
  });
});
