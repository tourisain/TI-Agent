/**
 * 思考档位的真值源：内核自带的模型目录（models.dev 生成物）里，每个模型都记着官方支持的
 * 档位，以及「档位 → 服务商实际收到的值」的映射。这里只读它，不另抄一份会过期的表。
 *
 * 目录没写清楚的地方按厂商公开口径补（见 minimaxThinking）。
 */
import type { Api, Model, OpenAICompletionsCompat, ThinkingLevelMap } from '@earendil-works/pi-ai';
import { reasoningEffortLevels } from '../../shared/llm-presets';

/** 预设 → 目录里的提供商标识（按顺序找，第一个命中即用）。 */
const PRESET_CATALOG: Record<string, string[]> = {
  deepseek: ['deepseek'],
  minimax: ['minimax-cn', 'minimax'],
  'zhipu-coding': ['zai-coding-cn', 'zai'],
};

/**
 * 模型 id 前缀 → 目录里的厂商。同一个模型 id 在目录里常有好几条（网关、代售、自建），
 * 按厂商认才认得准：'deepseek-v4-pro' 要找 DeepSeek 自己那条，不是 Azure 部署那条。
 */
const VENDOR_BY_PREFIX: [string, string][] = [
  ['deepseek', 'deepseek'],
  ['glm', 'zai'],
  ['minimax', 'minimax-cn'],
  ['gpt', 'openai'],
  ['o3', 'openai'],
  ['kimi', 'moonshotai-cn'],
];

export interface ModelThinking {
  /** 应用侧档位（none＝关闭思考），由弱到强；空数组＝该模型没有可选的思考档位。 */
  levels: string[];
  /** 内核档位映射：键是内核档位，值是服务商实际收到的值（null＝该档不支持）。 */
  levelMap?: ThinkingLevelMap;
  /** 思考参数在请求体里的格式（thinking.type / reasoning_effort…）。 */
  thinkingFormat?: OpenAICompletionsCompat['thinkingFormat'];
  /** 服务商是否接受 reasoning_effort。 */
  supportsReasoningEffort?: boolean;
  /** 回放助手消息时是否要带空的 reasoning_content。 */
  requiresReasoningContent?: boolean;
  /** 模型是否支持思考（与档位无关：M2 系列永远在思考，但深度不可调）。 */
  reasoning: boolean;
}

type Catalog = Record<string, Record<string, Model<Api>>>;

let catalog: Catalog | undefined;
let byId: Map<string, Model<Api>[]> | undefined;
let supported: ((model: Model<Api>) => string[]) | undefined;
let pending: Promise<void> | undefined;

/**
 * 载入模型目录。内核是纯 ESM，主进程产物是 CJS，只能动态 import。
 * 载入失败不致命：档位退回用户手勾的列表，其它功能照常。
 */
export function loadModelCatalog(): Promise<void> {
  pending ??= Promise.all([
    import('@earendil-works/pi-ai/providers/all'),
    import('@earendil-works/pi-ai'),
  ])
    .then(([all, ai]) => {
      const map: Catalog = {};
      const index = new Map<string, Model<Api>[]>();
      for (const provider of all.getBuiltinProviders()) {
        const models = all.getBuiltinModels(provider);
        map[provider] = Object.fromEntries(models.map((model) => [model.id, model]));
        for (const model of models) {
          const list = index.get(model.id);
          if (list) list.push(model);
          else index.set(model.id, [model]);
        }
      }
      catalog = map;
      byId = index;
      supported = ai.getSupportedThinkingLevels;
    })
    .catch(() => {
      catalog = undefined;
    });
  return pending;
}

/**
 * 目录条目：先按预设找对应厂商，再按模型 id 认厂商（同名模型在目录里有多条时别认错）。
 */
function findModel(model: string, presetId?: string | null): Model<Api> | undefined {
  if (!catalog) return undefined;
  for (const provider of (presetId ? PRESET_CATALOG[presetId] : undefined) ?? []) {
    const hit = catalog[provider]?.[model];
    if (hit) return hit;
  }
  const candidates = byId?.get(model);
  if (!candidates?.length) return undefined;
  // 我们注册的是 OpenAI 兼容协议，优先同协议的条目。
  const openai = candidates.filter((entry) => entry.api === 'openai-completions');
  const pool = openai.length ? openai : candidates;
  const vendor = VENDOR_BY_PREFIX.find(([token]) => model.toLowerCase().startsWith(token));
  const named = vendor ? pool.find((entry) => entry.provider === vendor[1]) : undefined;
  return named ?? pool[0];
}

/**
 * 目录里同一个模型的 compat 按协议各不相同（Anthropic / Bedrock 各有一套），
 * 这里只取 OpenAI 兼容协议认得的思考相关字段。
 */
function compatOf(entry: Model<Api>): OpenAICompletionsCompat {
  return (entry.compat ?? {}) as OpenAICompletionsCompat;
}

/**
 * 目录里没有档位映射的 MiniMax 条目（M3、M2 系列）按厂商公开口径补：
 * M3 只有「思考 / 不思考」两种模式，官方明确短期内不提供思考等级；M2 系列只能思考、不能关。
 * 映射写全（其余档位标 null）是为了让内核自己把越界的档位降级成「不思考」，不会把参数发给服务端。
 * 1.10 起目录给 M3.1-Flash 与 M4 带了真实档位映射（forceAdaptiveThinking），那些以目录为准，不再覆盖。
 */
function minimaxThinking(
  model: string,
  entry: Model<Api>,
): { levels: string[]; levelMap: ThinkingLevelMap } | undefined {
  if (entry.thinkingLevelMap) return undefined;
  const closed = {
    off: null,
    minimal: null,
    low: null,
    medium: null,
    high: null,
    xhigh: null,
    max: null,
  };
  if (/^MiniMax-M3/i.test(model))
    return { levels: ['none', 'high'], levelMap: { ...closed, off: 'none', high: 'high' } };
  if (/^MiniMax-M2/i.test(model)) return { levels: [], levelMap: closed };
  return undefined;
}

/** 目录条目 → 应用侧档位。 */
function appLevels(entry: Model<Api>): string[] {
  if (!entry.reasoning) return [];
  // 服务商不收 reasoning_effort：思考只有「关 / 开」两档。
  if (compatOf(entry).supportsReasoningEffort === false) return ['none', 'high'];
  return (supported?.(entry) ?? [])
    .map((level) => (level === 'off' ? 'none' : level))
    .filter((level) => (reasoningEffortLevels as readonly string[]).includes(level));
}

/** 模型的思考能力：档位、映射与请求体格式。目录里没有这个模型时返回 undefined。 */
export function modelThinking(model: string, presetId?: string | null): ModelThinking | undefined {
  const entry = findModel(model, presetId);
  if (!entry) return undefined;
  const compat = compatOf(entry);
  const override = minimaxThinking(model, entry);
  return {
    levels: override ? override.levels : appLevels(entry),
    levelMap: override ? override.levelMap : entry.thinkingLevelMap,
    thinkingFormat: compat.thinkingFormat,
    supportsReasoningEffort: compat.supportsReasoningEffort,
    requiresReasoningContent: compat.requiresReasoningContentOnAssistantMessages,
    reasoning: entry.reasoning,
  };
}

/** 模型的官方单价（每百万 token，美元口径）：模型目录里就带着，用户不用手填。 */
export function modelCost(
  model: string,
  presetId?: string | null,
): { input: number; output: number; cacheRead: number; cacheWrite: number } | undefined {
  const cost = findModel(model, presetId)?.cost;
  if (!cost) return undefined;
  return {
    input: cost.input ?? 0,
    output: cost.output ?? 0,
    cacheRead: cost.cacheRead ?? 0,
    cacheWrite: cost.cacheWrite ?? 0,
  };
}

/**
 * 模型目录里的真实上下文窗口（models.dev 生成物）：认不到返回 undefined。
 *
 * 「上下文预算」按它回落：目录里 1M 的模型才给 1M，目录里没有的模型仍按
 * 256K 走 —— 假装一个模型有 6M 窗口只会换来服务端的 400。
 */
export function modelContextWindow(model: string, presetId?: string | null): number | undefined {
  return findModel(model, presetId)?.contextWindow;
}

/**
 * 生效档位：目录说了算；用户手勾的只是在真实档位里做减法。
 * 目录里没有的模型就只能靠用户手勾，空列表＝不显示思考强度。
 */
export function effortLevelsFor(
  model: string,
  presetId: string | null | undefined,
  stored: string[] | undefined,
): string[] {
  const real = modelThinking(model, presetId)?.levels;
  if (!real) return stored ?? [];
  if (!stored?.length) return real;
  const narrowed = stored.filter((level) => real.includes(level));
  return narrowed.length ? narrowed : real;
}

/**
 * 生效的默认档位：必须是生效档位之一。
 * 默认开着思考 —— 取最弱的一档思考强度（'none' 是「关闭思考」，只在模型只有这一档时才选它）。
 */
export function effortFor(levels: string[], stored: string | undefined): string | undefined {
  if (!levels.length) return undefined;
  if (stored && levels.includes(stored)) return stored;
  return levels.find((level) => level !== 'none') ?? levels[0];
}
