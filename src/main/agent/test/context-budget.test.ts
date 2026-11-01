// 上下文预算：默认 256K、最高 512K；窗口按模型真实能力回落，记忆比窗口宽。
import { describe, expect, it } from 'vitest';

import { budgetTokens, planContextWindow } from '../context-budget';

describe('上下文预算', () => {
  it('档位只有 256K 与 512K，默认 256K', () => {
    expect(budgetTokens('256k')).toBe(256_000);
    expect(budgetTokens('512k')).toBe(512_000);
  });

  it('512K 档：窗口 512K，模型只支持 200K 就按 200K 走', () => {
    expect(planContextWindow({ modelWindow: 1_000_000, tier: '512k' }).window).toBe(512_000);
    expect(planContextWindow({ modelWindow: 200_000, tier: '512k' }).window).toBe(200_000);
  });

  it('256K 档：窗口 256K', () => {
    expect(planContextWindow({ modelWindow: 1_000_000, tier: '256k' }).window).toBe(256_000);
  });

  it('模型不在目录里就按档位走（用户自己选的，别让动作看起来没生效）', () => {
    expect(planContextWindow({ tier: '256k' }).window).toBe(256_000);
    expect(planContextWindow({ tier: '512k' }).window).toBe(512_000);
  });

  it('用户手填的窗口优先于档位', () => {
    const plan = planContextWindow({ configured: 8192, modelWindow: 1_000_000, tier: '512k' });
    expect(plan.window).toBe(8192);
  });

  it('记忆比窗口宽：超出窗口的历史仍在记录里，能召回', () => {
    expect(planContextWindow({ tier: '256k' }).memory).toBe(256_000 * 4);
    expect(planContextWindow({ tier: '512k' }).memory).toBe(512_000 * 4);
  });
});
