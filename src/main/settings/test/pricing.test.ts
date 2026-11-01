// 模型价格表：文本解析、坏行处理与花费换算。
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let database: DatabaseSync;

vi.mock('../../database', () => ({ getDatabase: () => database }));

import { formatPricing, parsePricing, savedPricing, savePricing, sessionCost } from '../pricing';

beforeEach(() => {
  database = new DatabaseSync(':memory:');
  database.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
});

describe('parsePricing', () => {
  it('每行「模型id 输入 输出 缓存读」，空格或逗号都行', () => {
    const { table, errors } = parsePricing('gpt-5 7 42 0.7\ndeepseek-chat,2,8,0.4');
    expect(errors).toEqual([]);
    expect(table).toEqual({
      'gpt-5': { input: 7, output: 42, cacheRead: 0.7 },
      'deepseek-chat': { input: 2, output: 8, cacheRead: 0.4 },
    });
  });

  it('空行与注释忽略', () => {
    const { table, errors } = parsePricing('\n# 注释\nm 1 2 3\n');
    expect(errors).toEqual([]);
    expect(Object.keys(table)).toEqual(['m']);
  });

  it('坏行只报自己，好行照收', () => {
    const { table, errors } = parsePricing('坏行\ngood 1 2 3\nalso-bad a b c');
    expect(Object.keys(table)).toEqual(['good']);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('第 1 行');
  });

  it('负数与非法数字不收', () => {
    const { table, errors } = parsePricing('m -1 2 3\nn 1 x 3');
    expect(table).toEqual({});
    expect(errors).toHaveLength(2);
  });
});

describe('formatPricing', () => {
  it('与解析互为逆运算', () => {
    const text = 'gpt-5 7 42 0.7';
    expect(formatPricing(parsePricing(text).table)).toBe(text);
  });
});

describe('sessionCost', () => {
  const table = { 'gpt-5': { input: 7, output: 42, cacheRead: 0.7 } };

  it('按每百万 token 单价换算', () => {
    // 100 万输入 + 100 万输出 + 100 万缓存读 = 7 + 42 + 0.7 元
    expect(
      sessionCost('gpt-5', { input: 1_000_000, output: 1_000_000, cacheRead: 1_000_000 }, table),
    ).toEqual({ amount: 49.7, estimated: false });
  });

  it('没有该模型的价格时用目录里的官方费率（标成估算）', () => {
    expect(sessionCost('other', { input: 10, output: 10, cacheRead: 0 }, table, 2)).toEqual({
      amount: 14.4,
      estimated: true,
    });
  });

  it('两条口径都没有就不给数（宁可没有也不猜）', () => {
    expect(sessionCost('other', { input: 10, output: 10, cacheRead: 0 }, table)).toBeUndefined();
    expect(sessionCost('other', { input: 10, output: 10, cacheRead: 0 }, table, 0)).toBeUndefined();
    expect(sessionCost(null, { input: 10, output: 10, cacheRead: 0 }, table, 2)).toBeUndefined();
  });
});

describe('savedPricing', () => {
  it('读到的表会缓存：流式期每帧再读就是每帧一次 SQL', () => {
    savePricing('gpt-5 7 42 0.7');
    expect(savedPricing()['gpt-5']).toEqual({ input: 7, output: 42, cacheRead: 0.7 });

    // 直接改库（模拟别的入口改了设置）：缓存期内读到的仍是旧值。
    database
      .prepare('INSERT OR REPLACE INTO workspace_settings VALUES (?, ?)')
      .run('model-pricing', JSON.stringify({ 'gpt-5': { input: 1, output: 2, cacheRead: 3 } }));
    expect(savedPricing()['gpt-5']!.input).toBe(7);
  });

  it('保存后缓存立刻失效：刚存的价格表下一帧就要用上', () => {
    savePricing('gpt-5 7 42 0.7');
    expect(savedPricing()['gpt-5']!.input).toBe(7);
    savePricing('gpt-5 1 2 3');
    expect(savedPricing()['gpt-5']!.input).toBe(1);
  });
});
