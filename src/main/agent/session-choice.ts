/**
 * 会话的模型选择：用哪个服务商、哪个模型、哪个思考档位，以及「用户钉死的模型被移除」这件事。
 *
 * 从 session.ts 搬出来的第二块：这些函数只读配置与数据库、算出一个选择，
 * 不碰会话实例与运行状态，所以能独立存在（`SessionRow` 只以类型身份回引，没有运行时循环）。
 */
import { getDatabase } from '../database';
import { savedRoutingPolicy } from '../settings/prefs';
import { llmModelSettings } from '../../shared/llm-presets';
import type { StoredLlmProvider } from '../credentials';
import {
  llmProviders,
  pickReachableProvider,
  routeCandidates,
  usableLlmProviders,
} from './providers';
import { effortFor, effortLevelsFor } from './model-capabilities';
import type { SessionModel } from './pi';
import type { SessionRow } from './session';

export type ModelChoice =
  | { kind: 'none' }
  | {
      kind: 'unavailable';
      providerId: string;
      providerName: string | null;
      model: string;
      effort: string | null;
    }
  | {
      kind: 'ready';
      selection: SessionModel;
      effortLevels: string[];
      stored: boolean;
      /** 自动模式：模型由路由策略挑，没有被会话钉死（端点不通时可以换一家）。 */
      auto: boolean;
    };

export function readyChoice(
  provider: StoredLlmProvider,
  model: string,
  effort: string | null,
  stored: boolean,
  auto = false,
): ModelChoice {
  const settings = llmModelSettings(provider, model);
  // 档位：用户手勾的优先，没勾过就按模型目录给该模型真实支持的档位。
  const effortLevels = effortLevelsFor(model, provider.presetId, settings.effortLevels);
  const valid = effort && effortLevels.includes(effort) ? effort : null;
  return {
    kind: 'ready',
    selection: {
      provider,
      model,
      effort: valid ?? effortFor(effortLevels, settings.effort) ?? null,
    },
    effortLevels,
    stored,
    auto,
  };
}

/**
 * 会话自己的选择优先；显式选过模型的会话不参与路由（用户点过就是钉死的）。
 * 没显式选过的：手动策略沿用最近发过消息的会话，那个也用不了时取第一个可用提供商的首个模型；
 * 本地优先 / 云端优先按策略排序后取第一个可用端点。
 */
export function modelChoice(meta: SessionRow): ModelChoice {
  const providers = llmProviders();
  const usable = usableLlmProviders(providers);
  if (meta.provider_id && meta.model) {
    const provider = usable.find(({ id }) => id === meta.provider_id);
    if (provider?.models.includes(meta.model))
      return readyChoice(provider, meta.model, meta.effort, true);
    return {
      kind: 'unavailable',
      providerId: meta.provider_id,
      providerName: providers.find(({ id }) => id === meta.provider_id)?.name ?? null,
      model: meta.model,
      effort: meta.effort,
    };
  }
  const policy = savedRoutingPolicy();
  if (!meta.provider_id && policy !== 'manual') {
    const [first] = routeCandidates(policy, usable);
    return first ? readyChoice(first, first.models[0]!, null, false, true) : { kind: 'none' };
  }
  const recent = getDatabase()
    .prepare(
      'SELECT provider_id, model, effort FROM sessions WHERE message_count > 0 AND provider_id IS NOT NULL ORDER BY updated_at DESC LIMIT 1',
    )
    .get() as Pick<SessionRow, 'provider_id' | 'model' | 'effort'> | undefined;
  const inherited = recent && usable.find(({ id }) => id === recent.provider_id);
  if (inherited && recent.model && inherited.models.includes(recent.model))
    return readyChoice(inherited, recent.model, recent.effort, false);
  const first = usable[0];
  return first ? readyChoice(first, first.models[0]!, null, false) : { kind: 'none' };
}

export function modelView(choice: ModelChoice) {
  if (choice.kind === 'ready')
    return {
      configured: true,
      providerId: choice.selection.provider.id,
      providerName: choice.selection.provider.name,
      model: choice.selection.model,
      modelUnavailable: false,
      effortLevels: choice.effortLevels,
      effort: choice.selection.effort,
      auto: choice.auto,
    };
  if (choice.kind === 'unavailable')
    return {
      configured: true,
      providerId: choice.providerId,
      providerName: choice.providerName,
      model: choice.model,
      modelUnavailable: true,
      effortLevels: [],
      effort: choice.effort,
    };
  return {
    configured: false,
    providerId: null,
    providerName: null,
    model: '',
    modelUnavailable: false,
    effortLevels: [],
    effort: null,
  };
}

/**
 * 自动路由时，判断模型说这个端点大概不通就换下一家。
 *
 * 省掉的是「明知端点不通，还要等内核重试三轮」的那十几秒。
 * 用户手动钉死的端点不换（点过就是钉死的）；判断不了就照旧。
 */
export async function reachableChoice(choice: ModelChoice): Promise<ModelChoice> {
  if (choice.kind !== 'ready' || !choice.auto) return choice;
  const candidates = routeCandidates(savedRoutingPolicy(), usableLlmProviders());
  const next = await pickReachableProvider(candidates, choice.selection.provider);
  if (!next) return choice;
  return readyChoice(next, next.models[0]!, null, false, true);
}
