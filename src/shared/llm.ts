/** 未填写的限制沿用运行时默认值。 */
export interface LlmModelSettings {
  contextWindow?: number;
  maxOutputTokens?: number;
  /** 模型可读图片（视觉输入）；文本输入固定开启，不另设字段。 */
  vision?: boolean;
  /**
   * 采样温度：按模型配置透传给服务端（OpenAI 兼容适配器原样并进请求体）。
   * 留空＝用服务端默认值。代码续写想要更稳就把温度调低。
   */
  temperature?: number;
  effortLevels?: string[];
  effort?: string;
}

/**
 * 地址是不是本机回环。
 *
 * 本地推理服务（llama-server / Ollama / vLLM / LM Studio）默认不开鉴权，
 * 让用户为它们编一个密钥既费事又没意义 —— 回环地址按「本地端点」处理，密钥可以留空。
 */
export function isLoopbackUrl(baseUrl: string): boolean {
  let host: string;
  try {
    host = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host === 'localhost' || host === '[::1]' || host === '::1') return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

/**
 * 实际发出去的鉴权串。
 *
 * 本地端点没有密钥时给一个占位串：llama-server / Ollama 默认不校验鉴权头，
 * 会原样忽略；真开了鉴权的本地服务由用户在设置里填自己的串。
 */
export function authTokenFor(provider: { apiKey: string; baseUrl: string }): string {
  return provider.apiKey || (isLoopbackUrl(provider.baseUrl) ? 'local' : '');
}

/** 常见本地推理服务的 OpenAI 兼容地址：填进「自定义」提供商即可用上自己的显卡。 */
export const LOCAL_ENDPOINT_HINTS: readonly { name: string; baseUrl: string }[] = [
  { name: 'llama.cpp', baseUrl: 'http://127.0.0.1:9931/v1' },
  { name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1' },
  { name: 'vLLM', baseUrl: 'http://127.0.0.1:8000/v1' },
  { name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1' },
];

/**
 * 路由策略：会话没有显式选模型时，按什么顺序挑模型服务。
 *
 * manual：沿用最近用过的服务，不自动换（默认，行为与过去一致）。
 * local-first / cloud-first：按本机优先或云端优先排序，端点不通时自动换下一家。
 */
export type RoutingPolicy = 'manual' | 'local-first' | 'cloud-first';

export const ROUTING_POLICIES: readonly RoutingPolicy[] = ['manual', 'local-first', 'cloud-first'];

/** LLM 提供商的脱敏视图：密钥永不返回 renderer。 */
export interface LlmProviderView {
  id: string;
  name: string;
  baseUrl: string;
  models: string[];
  modelConfigs?: Record<string, LlmModelSettings>;
  presetId: string | null;
  /** 启用只表示进入会话的模型候选；用哪个模型由会话自己决定。 */
  enabled: boolean;
  /**
   * 该端点认 Anthropic 风格的 cache_control 缓存断点。
   *
   * 认的话，请求会带缓存断点：提示词前缀命中缓存后按约十分之一的价计费。
   * 不认的端点收到这个字段会直接报错，所以只能由用户按自己的网关开。
   */
  cacheControl: boolean;
}

export interface LlmSaveInput {
  id?: string;
  name: string;
  baseUrl: string;
  /** 留空且 id 已存在时沿用已保存密钥（改地址同样不必重填）；新建时必填。 */
  apiKey?: string;
  models: string[];
  modelConfigs?: Record<string, LlmModelSettings>;
  presetId?: string | null;
  /** 端点认 Anthropic 风格缓存断点时置 true（默认关）。 */
  cacheControl?: boolean;
}

export interface LlmVerifyInput {
  /** 已保存的提供商 id；apiKey 留空时仅允许在其已保存地址检测存储密钥。 */
  id?: string;
  baseUrl: string;
  apiKey?: string;
}

export interface LlmVerifyResult {
  ok: boolean;
  message: string;
  /** 检测成功时端点返回的模型 id 列表，可能为空。 */
  models?: string[];
  /** 探测出的真实 API 根地址（例如裸源地址补上 /v1）；与填写值不同才出现，表单据此自动校正。 */
  baseUrl?: string;
  /** 探测往返耗时（毫秒）：接上本地 GPU 端点后，用它对比不同后端的快慢。 */
  latencyMs?: number;
}

export interface LlmApi {
  list(): Promise<LlmProviderView[]>;
  save(input: LlmSaveInput): Promise<LlmProviderView>;
  remove(id: string): Promise<void>;
  setEnabled(id: string, enabled: boolean): Promise<void>;
  verify(input: LlmVerifyInput): Promise<LlmVerifyResult>;
  verifyModel(
    input: LlmVerifyInput & { model: string; settings?: LlmModelSettings },
  ): Promise<LlmVerifyResult>;
}
