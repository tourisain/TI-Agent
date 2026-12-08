// 本机用量统计：从会话记录里取每次模型回复的 token 与费用，再汇总成今天/累计/按模型。
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { summarizeUsage, usageOfTranscript } from '../usage-ledger';
import type { UsageEntry } from '../../../shared/usage';

function line(value: unknown): string {
  return JSON.stringify(value);
}

function assistant(model: string, usage: Record<string, unknown>, timestamp: string): string {
  return line({
    type: 'message',
    message: { role: 'assistant', model, provider: 'p1', usage, timestamp },
  });
}

describe('本机用量统计', () => {
  it('从会话记录里取出每次模型回复的用量', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ti-usage-'));
    const file = join(dir, 'a.jsonl');
    writeFileSync(
      file,
      [
        assistant(
          'm1',
          { input: 100, output: 20, cacheRead: 5, cacheWrite: 0, cost: { total: 0.5 } },
          '2026-12-08T01:00:00Z',
        ),
        assistant(
          'm2',
          { input: 300, output: 40, cost: { total: 1.5, totalFromProvider: true } },
          '2026-12-08T02:00:00Z',
        ),
        line({ message: { role: 'user', content: 'hi' } }),
        '这一行是坏 JSON',
      ].join('\n'),
      'utf8',
    );
    const entries = usageOfTranscript(file);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      model: 'm1',
      input: 100,
      output: 20,
      cacheRead: 5,
      cost: 0.5,
    });
    expect(entries[1]?.costFromProvider).toBe(true);
  });

  it('超过 8MB 只读尾部，最新的记录照样取得到', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ti-usage-'));
    const file = join(dir, 'big.jsonl');
    // 8MB 是单文件上限：前面塞满垃圾行，最后一行才是要的数。
    const padding = `${line({ message: { role: 'user', content: 'x'.repeat(1000) } })}\n`.repeat(
      9000,
    );
    writeFileSync(
      file,
      `${padding}${assistant('m9', { input: 7, output: 3, cost: { total: 0.25 } }, '2026-12-08T03:00:00Z')}\n`,
      'utf8',
    );
    const entries = usageOfTranscript(file);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ model: 'm9', input: 7, output: 3, cost: 0.25 });
  });

  it('没有记录时给一句说明，不报错', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ti-usage-'));
    const file = join(dir, 'empty.jsonl');
    writeFileSync(file, '', 'utf8');
    const summary = summarizeUsage(usageOfTranscript(file), Date.now(), 1, false);
    expect(summary.records).toBe(0);
    expect(summary.emptyReason).toBeTruthy();
  });

  it('今天与累计分开算，并按模型拆开', () => {
    const now = new Date('2026-12-08T12:00:00').getTime();
    const today = new Date('2026-12-08T01:00:00').getTime();
    const older = new Date('2026-12-01T01:00:00').getTime();
    const entries: UsageEntry[] = [
      {
        ts: today,
        model: 'm1',
        provider: 'p1',
        input: 10,
        output: 5,
        cacheRead: 0,
        cacheWrite: 0,
        cost: 1,
        costFromProvider: false,
      },
      {
        ts: today,
        model: 'm1',
        provider: 'p1',
        input: 20,
        output: 5,
        cacheRead: 0,
        cacheWrite: 0,
        cost: 2,
        costFromProvider: false,
      },
      {
        ts: older,
        model: 'm2',
        provider: 'p1',
        input: 100,
        output: 50,
        cacheRead: 0,
        cacheWrite: 0,
        cost: 4,
        costFromProvider: true,
      },
    ];
    const summary = summarizeUsage(entries, now, 2, false);
    expect(summary.today.requests).toBe(2);
    expect(summary.today.tokens).toBe(40);
    expect(summary.today.cost).toBe(3);
    expect(summary.total.requests).toBe(3);
    expect(summary.total.tokens).toBe(190);
    expect(summary.total.cost).toBe(7);
    expect(summary.byModel).toHaveLength(2);
    // 按 token 从多到少排：m2 的量更大，排第一。
    expect(summary.byModel[0]?.model).toBe('m2');
    expect(summary.byModel[1]?.model).toBe('m1');
    expect(summary.byModel[1]?.requests).toBe(2);
  });
});
