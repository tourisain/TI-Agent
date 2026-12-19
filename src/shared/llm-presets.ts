/** LLM 提供商预设：只承载默认值，不含密钥；密钥只存在主进程的配置实例里。 */
import type { LlmModelSettings } from './llm';

export const LLM_MODEL_LIMIT = 64;
export const LLM_DEFAULT_CONTEXT_WINDOW = 256000;
export const LLM_DEFAULT_OUTPUT_TOKENS = 128000;

/** 推理档位与当前选择按模型保存。 */
export function llmModelSettings(
  provider: { modelConfigs?: Record<string, LlmModelSettings> },
  model: string,
): LlmModelSettings & { effortLevels: string[] } {
  const settings = provider.modelConfigs?.[model] ?? {};
  const effortLevels = settings.effortLevels ?? [];
  const preferred = settings.effort;
  const effort = preferred && effortLevels.includes(preferred) ? preferred : effortLevels[0];
  return { ...settings, effortLevels, effort };
}
export interface LlmProviderPreset {
  id: string;
  name: string;
  baseUrl: string;
  /** 新建配置的初始模型列表，第一个为默认模型；真实可用模型以「检测」返回为准。 */
  models: string[];
  /** 获取 API Key 的控制台地址；自定义预设没有。 */
  keyUrl?: string;
}

/** 推理强度档位：跨提供商的超集，按强度递增排序。 */
export const reasoningEffortLevels = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
] as const;

/** 档位的中文说法：none 是「关闭思考」，其余是思考深度。 */
const effortLevelLabels: Record<string, string> = {
  none: '关闭',
  minimal: '极低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '很高',
  max: '最高',
  ultra: '超高',
};

/** 档位显示名；空档位显示「默认」。 */
export function effortLevelLabel(level: string | null | undefined): string {
  if (!level) return '默认';
  return effortLevelLabels[level] ?? level;
}

export const llmProviderPresets: readonly LlmProviderPreset[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    models: ['deepseek-v4-pro', 'deepseek-flash'],
    keyUrl: 'https://platform.deepseek.com/api_keys',
  },
  {
    id: 'minimax',
    name: 'MiniMax',
    baseUrl: 'https://api.minimaxi.com/v1',
    models: ['MiniMax-M4', 'MiniMax-M3.1-Flash', 'MiniMax-M3', 'MiniMax-M2.7'],
    keyUrl: 'https://platform.minimaxi.com/',
  },
  {
    id: 'zhipu-coding',
    name: '智谱 Coding Plan',
    baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
    models: ['glm-5.4', 'glm-5.3', 'glm-5.3-flash'],
    keyUrl: 'https://bigmodel.cn/coding-plan/personal/overview',
  },
  { id: 'custom', name: '自定义', baseUrl: '', models: [] },
];

export function findLlmPreset(id: string | null | undefined): LlmProviderPreset | undefined {
  return llmProviderPresets.find((preset) => preset.id === id);
}
