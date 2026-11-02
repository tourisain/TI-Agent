// 压缩摘要的预算：内核把「摘要 token 上限」与「触发阈值留多少余量」绑在同一个
// reserveTokens 上（上限 = 0.8 × reserveTokens）。压缩发生时才把摘要预算调大 ——
// 触发阈值与切分点在压缩之前就定了，不受影响。
import { describe, expect, it } from 'vitest';
import { compressionSummaryBudget, raiseSummaryBudget } from '../pi';

describe('压缩摘要预算', () => {
  it('按窗口的四分之一给预算，小窗口仍按内核默认值走', () => {
    expect(compressionSummaryBudget(256_000)).toBe(64_000);
    expect(compressionSummaryBudget(512_000)).toBe(128_000);
    // 小窗口模型：不低于内核默认的 16384（摘要加保留的近期消息要装得下窗口）。
    expect(compressionSummaryBudget(32_000)).toBe(16_384);
  });

  it('压缩时把 reserveTokens 调大，够大时不动', () => {
    const preparation = { settings: { reserveTokens: 16_384 } };
    raiseSummaryBudget(preparation, 64_000);
    expect(preparation.settings.reserveTokens).toBe(64_000);
    // 已经比预算大就别往回改（用户自己调过的余量不该被压低）。
    raiseSummaryBudget(preparation, 32_000);
    expect(preparation.settings.reserveTokens).toBe(64_000);
  });
});
