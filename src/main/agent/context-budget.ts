/**
 * 上下文预算：这个会话能带多少历史、能记住多少历史。
 *
 * 两个数分开算，别混成一个：
 *
 * - **窗口**：这一轮直接发给模型的历史。按「用户手填 → 预算档位 → 模型真实窗口」
 *   取小的那个 —— 没有哪家的公开端点稳定支持单次发 1M 以上（Anthropic 的 1M 还是
 *   模型默认、且要服务商单独开），假装能就会换来服务端的 400。
 * - **记忆**：超出窗口的历史仍完整留在会话记录里，模型可以用 recall_history 找回来
 *   的那部分总量 —— 长程任务靠它不丢东西。
 *
 * 纯计算，不碰 IO：窗口与记忆两个数各自独立，改一边不影响另一边。
 */
import { CONTEXT_BUDGET_TIERS, type ContextBudgetTier } from '../../shared/settings';
import { LLM_DEFAULT_CONTEXT_WINDOW } from '../../shared/llm-presets';

/** 可召回的历史总量按窗口的多少倍算。 */
const MEMORY_MULTIPLE = 4;

export interface ContextWindowPlan {
  /** 这一轮发给模型的历史上限（token）。 */
  window: number;
  /** 可召回的历史总量（token）。 */
  memory: number;
}

/** 档位对应的 token 数。 */
export function budgetTokens(tier: ContextBudgetTier): number {
  return CONTEXT_BUDGET_TIERS.find((item) => item.id === tier)?.tokens ?? 256_000;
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
  // 窗口：用户手填 > 档位与模型真实窗口取小。
  // 模型不在目录里就不知道它真能吃多少：按档位走（这是用户自己选的），别再压回
  // 256K —— 那会让「调到 512K」这个动作看起来没生效。
  const ceiling = modelWindow ? Math.min(tierTokens, modelWindow) : tierTokens;
  const window = input.configured ?? ceiling ?? LLM_DEFAULT_CONTEXT_WINDOW;
  // 记忆比窗口宽：超出窗口的历史不再每轮都带，但还在记录里，模型按需召回。
  // shortcut: 4 倍。再宽就说明该分会话了，不是把一个会话撑大。
  const memory = tierTokens * MEMORY_MULTIPLE;
  return { window, memory };
}
