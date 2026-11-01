// 上下文预算：窗口按模型真实能力回落，记忆总量按档位走。
//
// 这两个数分开是关键：6M/12M 指会话能记住多少历史，不是一次能发多少 ——
// 没有任何模型支持单次发 6M token，假装能只会换来服务端的 400。
import { describe, expect, it } from 'vitest';

import { budgetTokens, planContextWindow } from '../context-budget';

describe('上下文预算', () => {
  it('跟随模型：窗口取模型真实值，记忆不限', () => {
    const plan = planContextWindow({ modelWindow: 1_000_000, tier: 'auto' });
    expect(plan.window).toBe(1_000_000);
    expect(plan.memory).toBe(Number.POSITIVE_INFINITY);
  });

  it('档位比模型窗口大时按模型窗口走', () => {
    const plan = planContextWindow({ modelWindow: 200_000, tier: '6m' });
    expect(plan.window).toBe(200_000);
    // 记忆总量按档位：会话能攒到 6M 的历史，超出窗口的仍可召回。
    expect(plan.memory).toBe(6_000_000);
  });

  it('档位比模型窗口小时按档位走', () => {
    const half = planContextWindow({ modelWindow: 1_000_000, tier: '512k' });
    expect(half.window).toBe(512_000);
    const one = planContextWindow({ modelWindow: 1_000_000, tier: '1m' });
    expect(one.window).toBe(1_000_000);
  });

  it('用户手填的窗口优先于档位', () => {
    const plan = planContextWindow({ configured: 8192, modelWindow: 1_000_000, tier: 'auto' });
    expect(plan.window).toBe(8192);
  });

  it('目录里没有的模型按 256K 走，不假装支持大窗口', () => {
    expect(planContextWindow({ tier: 'auto' }).window).toBe(256_000);
    expect(planContextWindow({ tier: '6m' }).window).toBe(256_000);
    // 记忆仍按档位：档位管的是能记住多少，不是能一次发多少。
    expect(planContextWindow({ tier: '6m' }).memory).toBe(6_000_000);
  });

  it('档位对应的 token 数', () => {
    expect(budgetTokens('auto')).toBe(0);
    expect(budgetTokens('256k')).toBe(256_000);
    expect(budgetTokens('1m')).toBe(1_000_000);
    expect(budgetTokens('12m')).toBe(12_000_000);
  });
});
