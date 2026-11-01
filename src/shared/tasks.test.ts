import { describe, expect, it } from 'vitest';
import { advanceAfterRun, nextRunAt, scheduleIntervalMinutes } from './tasks';

describe('任务调度', () => {
  it('一次任务的下次执行就是它自己指定的那一刻', () => {
    const at = '2026-11-01T10:00:00.000Z';
    const next = nextRunAt({ kind: 'once', at }, new Date('2026-11-01T09:00:00.000Z'));
    expect(next?.toISOString()).toBe(at);
  });

  it('每天的任务取当天该时刻，已经过了就顺延到明天', () => {
    const noon = new Date(2026, 10, 1, 12, 0, 0);
    expect(nextRunAt({ kind: 'daily', time: '09:00' }, noon)?.getDate()).toBe(2);
    const morning = new Date(2026, 10, 1, 8, 0, 0);
    expect(nextRunAt({ kind: 'daily', time: '09:00' }, morning)?.getDate()).toBe(1);
  });

  it('间隔任务按分钟或小时顺延', () => {
    const from = new Date(2026, 10, 1, 10, 0, 0);
    expect(scheduleIntervalMinutes({ kind: 'interval', every: 2, unit: 'hour' })).toBe(120);
    expect(nextRunAt({ kind: 'interval', every: 2, unit: 'hour' }, from)?.getHours()).toBe(12);
    expect(nextRunAt({ kind: 'interval', every: 15, unit: 'minute' }, from)?.getMinutes()).toBe(15);
  });

  it('一次任务跑完就没有下一次，每天的任务顺延到明天同一时刻', () => {
    const fired = new Date(2026, 10, 1, 10, 0, 0);
    expect(advanceAfterRun({ kind: 'once', at: fired.toISOString() }, fired)).toBeNull();
    expect(advanceAfterRun({ kind: 'daily', time: '10:00' }, fired)?.getDate()).toBe(2);
  });
});
