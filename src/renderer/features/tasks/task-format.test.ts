import { describe, expect, it } from 'vitest';
import { scheduleText, toLocalInput } from './task-format';

describe('任务展示', () => {
  it('调度说明按方式给中文说法', () => {
    expect(scheduleText({ kind: 'daily', time: '09:30' })).toBe('每天 09:30');
    expect(scheduleText({ kind: 'interval', every: 2, unit: 'hour' })).toBe('每隔 2 小时');
    expect(scheduleText({ kind: 'interval', every: 15, unit: 'minute' })).toBe('每隔 15 分钟');
  });

  it('datetime-local 输入框拿到的是本地时间', () => {
    expect(toLocalInput(new Date(2026, 10, 1, 9, 5))).toBe('2026-11-01T09:05');
  });
});
