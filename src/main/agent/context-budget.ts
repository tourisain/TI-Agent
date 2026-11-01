/**
 * 上下文预算：这个会话能带多少历史、能记住多少历史。
 *
 * 两个数分开算，别混成一个：
 *
 * - **窗口**：这一轮直接发给模型的历史。按「用户手填 → 预算档位 → 模型真实窗口」
 *   取小的那个 —— 没有任何模型支持单次发 6M token（Anthropic 1M 已是上限），
 *   假装能就会换来服务端的 400。
 * - **记忆**：超出窗口的历史仍完整留在会话记录里，模型可以用 recall_history
 *   找回来的那部分总量。6M / 12M 两档说的是它：会话能攒到那么多历史，
 *   随时按需取回 —— 这才是长程任务真实可行的形态。
 *
 * 纯计算，不碰 IO：窗口与记忆两个数各自独立，改一边不影响另一边。
 */
import { CONTEXT_BUDGET_TIERS, type ContextBudgetTier } from '../../shared/settings';
import { LLM_DEFAULT_CONTEXT_WINDOW } from '../../shared/llm-presets';

export interface ContextWindowPlan {
  /** 这一轮发给模型的历史上限（token）。 */
  window: number;
  /** 可召回的历史总量（token）；Infinity 表示记录一直可召回。 */
  memory: number;
}

/** 档位对应的 token 数；「跟随模型」是 0（表示不限，取模型自己的窗口）。 */
export function budgetTokens(tier: ContextBudgetTier): number {
  return CONTEXT_BUDGET_TIERS.find((item) => item.id === tier)?.tokens ?? 0;
}

/**
 * 算窗口与记忆。
 *
 * @param configured 用户在模型设置里手填的窗口：明确意图，最高优先。
 * @param modelWindow 模型目录里的真实窗口；目录里没有就是 undefined。
 */
export function planContextWindow(input: {
  configured?: number;
  modelWindow?: number;
  tier: ContextBudgetTier;
}): ContextWindowPlan {
  const tierTokens = budgetTokens(input.tier);
  const modelWindow = input.modelWindow;
  // 窗口：用户手填 > 档位与模型真实窗口取小 > 目录里没有的模型按默认 256K。
  // 目录里没有就不知道它真能吃多少 —— 按默认走，不假装支持 6M。
  const ceiling = modelWindow
    ? tierTokens === 0
      ? modelWindow
      : Math.min(tierTokens, modelWindow)
    : undefined;
  const window = input.configured ?? ceiling ?? LLM_DEFAULT_CONTEXT_WINDOW;
  // 记忆：跟随模型时不设限（记录一直可召回）；选了就以档位为准。
  const memory = tierTokens === 0 ? Number.POSITIVE_INFINITY : tierTokens;
  return { window, memory };
}
