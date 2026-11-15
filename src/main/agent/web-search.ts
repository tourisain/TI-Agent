import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getDatabase } from '../database';
import { loadLlmConfig } from '../credentials';
import { loadSealedJson, saveSealedJson, sealedRoot } from '../sealed-store';
import type {
  WebSearchEntry,
  WebSearchEntrySummary,
  WebSearchEntryView,
  WebSearchKeySource,
} from '../../shared/capabilities';
import { readDisabledTools, setBuiltinCapabilities } from './tools';
import { searchDeepSeek } from './deepseek';
import { offlineMode } from './offline';

// 搜索服务配置（设置 › 内置能力 › 网络）：可存多条（同类型可重复，供多账号复用额度），
// 聊天输入框左下角选择当前使用哪一条；应用不内置搜索服务。
//
// 配置（含 API Key 与自定义请求头）整体存在加密文件里，不进 SQLite ——
// 明文躺在库里，导一次备份就跟着备份走了一遍。
const CONFIG_KEY = 'web-search-api';
const SEALED_NAME = 'web-search' as const;
const REQUEST_TIMEOUT_MS = 15000;
// 4 类服务各留多账号余量且列表一屏可浏览；再大主要防配置堆积。
const ENTRY_LIMIT = 16;

// 请求头键限 HTTP token 字符；条数封顶防滥用。
const headerKeySchema = z.string().regex(/^[\w!#$%&'*+\-.^`|~]{1,128}$/);
const headersSchema = z
  .record(headerKeySchema, z.string().min(1).max(2048))
  .refine((headers) => Object.keys(headers).length <= 32, '自定义请求头最多 32 条');

const nameSchema = z.string().trim().min(1).max(64);
const uuid = z.string().uuid();
/** 密钥允许留空：界面拿不到真值，留空表示「不改这一项」。 */
const apiKeySchema = z.string().trim().max(256);

export const webSearchEntrySchema = z.discriminatedUnion('provider', [
  z
    .object({
      id: uuid,
      name: nameSchema,
      provider: z.literal('brave'),
      apiKey: z.string().trim().min(1).max(256),
    })
    .strict(),
  z
    .object({
      id: uuid,
      name: nameSchema,
      provider: z.literal('google'),
      apiKey: z.string().trim().min(1).max(256),
      cx: z.string().trim().min(1).max(128),
    })
    .strict(),
  z
    .object({
      id: uuid,
      name: nameSchema,
      provider: z.literal('custom'),
      url: z.string().url().max(2048),
      headers: headersSchema.optional(),
    })
    .strict(),
  z
    .object({
      id: uuid,
      name: nameSchema,
      provider: z.literal('deepseek'),
      apiKey: z.string().trim().min(1).max(256),
      useForFetch: z.boolean(),
    })
    .strict(),
]);

/** 保存入参：id 省略表示新建。密钥允许留空（留空 = 沿用已存的那一份）。 */
export const webSearchEntryInputSchema = z.discriminatedUnion('provider', [
  z
    .object({
      id: uuid.optional(),
      name: nameSchema,
      provider: z.literal('brave'),
      apiKey: apiKeySchema,
    })
    .strict(),
  z
    .object({
      id: uuid.optional(),
      name: nameSchema,
      provider: z.literal('google'),
      apiKey: apiKeySchema,
      cx: z.string().trim().min(1).max(128),
    })
    .strict(),
  z
    .object({
      id: uuid.optional(),
      name: nameSchema,
      provider: z.literal('custom'),
      url: z.string().url().max(2048),
      headers: headersSchema.optional(),
    })
    .strict(),
  z
    .object({
      id: uuid.optional(),
      name: nameSchema,
      provider: z.literal('deepseek'),
      apiKey: apiKeySchema,
      useForFetch: z.boolean(),
    })
    .strict(),
]);

const registrySchema = z
  .object({
    providers: z.array(webSearchEntrySchema).max(ENTRY_LIMIT),
    selectedId: uuid.nullable(),
  })
  .strict();

interface Registry {
  providers: WebSearchEntry[];
  selectedId: string | null;
}

function emptyRegistry(): Registry {
  return { providers: [], selectedId: null };
}

/**
 * 读配置：加密文件优先。
 *
 * 旧版本把配置明文放在 workspace_settings 里 —— 第一次读到就搬进加密文件，再把旧行删掉，
 * 明文不留。搬之前先写加密文件，写失败就还留在原处（不丢配置）。
 */
function readRegistry(): Registry {
  const sealed = loadSealedJson<Registry>(sealedRoot(), SEALED_NAME);
  if (sealed) return sealed;
  const row = getDatabase()
    .prepare('SELECT value FROM workspace_settings WHERE key=?')
    .get(CONFIG_KEY) as { value: string } | undefined;
  if (!row) return emptyRegistry();
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.value);
  } catch {
    return emptyRegistry();
  }
  const current = registrySchema.safeParse(parsed);
  const registry = current.success ? current.data : emptyRegistry();
  saveSealedJson(sealedRoot(), SEALED_NAME, registry);
  getDatabase().prepare('DELETE FROM workspace_settings WHERE key=?').run(CONFIG_KEY);
  return registry;
}

function writeRegistry(registry: Registry): void {
  saveSealedJson(sealedRoot(), SEALED_NAME, registrySchema.parse(registry));
}

/** 给界面的脱敏条目：密钥与自定义请求头不出主进程。 */
function viewOf(entry: WebSearchEntry): WebSearchEntryView {
  switch (entry.provider) {
    case 'brave':
      return { id: entry.id, name: entry.name, provider: 'brave', hasKey: entry.apiKey.length > 0 };
    case 'google':
      return {
        id: entry.id,
        name: entry.name,
        provider: 'google',
        hasKey: entry.apiKey.length > 0,
        cx: entry.cx,
      };
    case 'custom':
      return {
        id: entry.id,
        name: entry.name,
        provider: 'custom',
        url: entry.url,
        hasHeaders: Object.keys(entry.headers ?? {}).length > 0,
      };
    case 'deepseek':
      return {
        id: entry.id,
        name: entry.name,
        provider: 'deepseek',
        hasKey: entry.apiKey.length > 0,
        useForFetch: entry.useForFetch,
      };
  }
}

export function listWebSearchEntries(): WebSearchEntryView[] {
  return readRegistry().providers.map(viewOf);
}

/** 当前选用的条目（聊天侧选择器的记录）；null = 未选或无配置。 */
export function readWebSearchConfig(): WebSearchEntry | null {
  const { providers, selectedId } = readRegistry();
  return providers.find(({ id }) => id === selectedId) ?? null;
}

/** 取条目里的密钥；自定义端点没有这个字段。 */
function apiKeyOf(entry: unknown): string {
  if (entry && typeof entry === 'object' && 'apiKey' in entry)
    return typeof entry.apiKey === 'string' ? entry.apiKey : '';
  return '';
}

/**
 * 合并密钥：界面拿不到真值，只能用「留空 = 不改」表达。
 *
 * 换了服务商就是另一条配置 —— 这时不能沿用旧的密钥（会把 A 的密钥存成 B 的），
 * 必须重填一次。
 */
function mergeSecret(
  previous: WebSearchEntry | undefined,
  input: z.infer<typeof webSearchEntryInputSchema>,
): WebSearchEntry {
  const typed = apiKeyOf(input);
  if (!previous) {
    if (typed !== undefined && !typed) throw new Error('API Key 不能为空。');
    return { ...input, id: input.id ?? randomUUID() } as WebSearchEntry;
  }
  if (previous.provider !== input.provider) {
    if (typed !== undefined && !typed) throw new Error('换了搜索服务，API Key 要重新填一次。');
    return { ...input, id: previous.id } as WebSearchEntry;
  }
  if (previous.provider === 'custom' && input.provider === 'custom')
    return {
      ...input,
      id: previous.id,
      headers: input.headers ?? previous.headers,
    } as WebSearchEntry;
  return {
    ...input,
    id: previous.id,
    apiKey: typed || apiKeyOf(previous),
  } as WebSearchEntry;
}

/** 新建或更新一条配置；新建即选中并启用 web_search（填完就是要用），更新不改选中。返回脱敏列表。 */
export function saveWebSearchEntry(
  input: z.infer<typeof webSearchEntryInputSchema>,
): WebSearchEntryView[] {
  const registry = readRegistry();
  const exists = input.id != null && registry.providers.some(({ id }) => id === input.id);
  // 幽灵 id（别处已删除的草稿）按新建追加会静默复活条目，明确报错让用户重建。
  if (input.id != null && !exists) throw new Error('搜索服务配置不存在，可能已被删除');
  if (!exists && registry.providers.length >= ENTRY_LIMIT)
    throw new Error(`搜索服务配置最多 ${ENTRY_LIMIT} 条，请先删除部分配置`);
  const previous = exists ? registry.providers.find(({ id }) => id === input.id) : undefined;
  const saved = mergeSecret(previous, input);
  const providers = exists
    ? registry.providers.map((item) => (item.id === saved.id ? saved : item))
    : [...registry.providers, saved];
  writeRegistry({ providers, selectedId: exists ? registry.selectedId : saved.id });
  if (!exists) setBuiltinCapabilities(['web_search'], true);
  return providers.map(viewOf);
}

/** 删除一条配置；删的是选中项时回落到剩余第一条；删空即关闭搜索，停用 web_search。 */
export function removeWebSearchEntry(id: string): WebSearchEntryView[] {
  const registry = readRegistry();
  const providers = registry.providers.filter((item) => item.id !== id);
  const selectedId = registry.selectedId === id ? (providers[0]?.id ?? null) : registry.selectedId;
  writeRegistry({ providers, selectedId });
  if (selectedId === null) setBuiltinCapabilities(['web_search'], false);
  return providers.map(viewOf);
}

/** 聊天侧选择器的数据：脱敏条目（不含密钥与自定义请求头）与当前选中。 */
export function listWebSearchOptions(): {
  entries: WebSearchEntrySummary[];
  selectedId: string | null;
} {
  const { providers, selectedId } = readRegistry();
  return {
    entries: providers.map(({ id, name, provider }) => ({ id, name, provider })),
    selectedId:
      !readDisabledTools().has('web_search') && providers.some(({ id }) => id === selectedId)
        ? selectedId
        : null,
  };
}

/** 聊天侧选择当前使用哪条配置；选择即视为要用搜索，顺带确保 web_search 工具开启；
 *  null = 关闭联网搜索，清空选中并关掉 web_search（web_fetch 仍走本地抓取）。 */
export function selectWebSearchEntry(id: string | null): void {
  if (id === null) {
    writeRegistry({ ...readRegistry(), selectedId: null });
    setBuiltinCapabilities(['web_search'], false);
    return;
  }
  const registry = readRegistry();
  if (!registry.providers.some((item) => item.id === id))
    throw new Error('搜索服务配置不存在，可能已被删除');
  writeRegistry({ ...registry, selectedId: id });
  setBuiltinCapabilities(['web_search'], true);
}

/** DeepSeek 官方端点判定：只认 api.deepseek.com，中转或自建网关一律不算。 */
function isDeepSeekEndpoint(baseUrl: string): boolean {
  try {
    return /(^|\.)api\.deepseek\.com$/i.test(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

/** 可导入密钥的 DeepSeek 模型供应商（不含密钥）：启用的排最前。 */
export function listWebSearchKeySources(): WebSearchKeySource[] {
  return loadLlmConfig()
    .providers.filter((provider) => provider.apiKey && isDeepSeekEndpoint(provider.baseUrl))
    .sort((a, b) => Number(b.enabled) - Number(a.enabled))
    .map(({ id, name }) => ({ id, name }));
}

/**
 * 从「模型供应商」复制一份 DeepSeek 搜索配置：密钥在主进程内部搬，界面拿不到真值。
 *
 * 供应商不存在、未配置密钥或不是官方端点时返回 null。
 */
export function importWebSearchKey(providerId: string): WebSearchEntryView[] | null {
  const provider = loadLlmConfig().providers.find(({ id }) => id === providerId);
  if (!provider?.apiKey || !isDeepSeekEndpoint(provider.baseUrl)) return null;
  const entries = saveWebSearchEntry({
    name: `DeepSeek（${provider.name}）`,
    provider: 'deepseek',
    apiKey: provider.apiKey,
    useForFetch: false,
  });
  return entries;
}

interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

function searchError(status: number): Error {
  if (status === 401 || status === 403)
    return new Error(`搜索服务认证失败（HTTP ${status}），请检查 API Key 或端点配置`);
  return new Error(`搜索失败（HTTP ${status}）`);
}

const compact = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

// Brave 固定走为大模型设计的 LLM Context 端点：grounding.generic（普通网页）
// 与 map/poi（本地召回）同构，均为 { url, title, snippets[] }，snippets 是
// 从页面抽取的内容片段而非搜索摘要。
async function searchBrave(
  query: string,
  count: number,
  freshness: string | undefined,
  apiKey: string,
): Promise<WebSearchResult[]> {
  const params = new URLSearchParams({ q: query, count: String(count) });
  if (freshness) params.set('freshness', freshness);
  const response = await fetch(`https://api.search.brave.com/res/v1/llm/context?${params}`, {
    headers: { accept: 'application/json', 'x-subscription-token': apiKey },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw searchError(response.status);
  const payload = (await response.json()) as {
    grounding?: {
      generic?: { url?: string | null; title?: string | null; snippets?: string[] }[];
      map?: { url?: string | null; title?: string | null; snippets?: string[] }[];
      poi?: { url?: string | null; title?: string | null; snippets?: string[] } | null;
    };
  };
  const groups = [
    ...(payload.grounding?.generic ?? []),
    ...(payload.grounding?.map ?? []),
    ...(payload.grounding?.poi ? [payload.grounding.poi] : []),
  ];
  return groups.flatMap((item) =>
    item.url
      ? [
          {
            url: item.url,
            title: compact(item.title) || item.url,
            snippet: compact((item.snippets ?? []).join(' ')),
          },
        ]
      : [],
  );
}

async function searchGoogle(
  query: string,
  count: number,
  apiKey: string,
  cx: string,
): Promise<WebSearchResult[]> {
  const params = new URLSearchParams({ key: apiKey, cx, q: query, num: String(count) });
  const response = await fetch(`https://www.googleapis.com/customsearch/v1?${params}`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw searchError(response.status);
  const payload = (await response.json()) as {
    items?: { title?: string | null; link?: string | null; snippet?: string | null }[];
  };
  return (payload.items ?? []).flatMap((item) =>
    item.link
      ? [
          {
            url: item.link,
            title: compact(item.title) || item.link,
            snippet: compact(item.snippet),
          },
        ]
      : [],
  );
}

// 自定义端点：SearXNG 兼容 JSON（{ results: [{ title, url, content }] }）；
// 注册的自定义请求头随请求发送（适配用户自备的鉴权/加密策略），可覆盖默认 accept。
async function searchCustomEndpoint(
  query: string,
  endpoint: string,
  headers: Record<string, string> | undefined,
): Promise<WebSearchResult[]> {
  const params = new URLSearchParams({ q: query, format: 'json' });
  const response = await fetch(`${endpoint}?${params}`, {
    headers: { accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw searchError(response.status);
  const payload = (await response.json()) as {
    results?: { url?: string | null; title?: string | null; content?: string | null }[];
    // SearXNG 把无响应引擎序列化为 [引擎名, 错误文案] 元组的数组。
    unresponsive_engines?: (string | [string, string])[];
  };
  const results = (payload.results ?? []).flatMap((item) =>
    item.url
      ? [{ url: item.url, title: compact(item.title) || item.url, snippet: compact(item.content) }]
      : [],
  );
  if (results.length === 0 && (payload.unresponsive_engines?.length ?? 0) > 0) {
    const engines = payload
      .unresponsive_engines!.map((entry) => (Array.isArray(entry) ? entry[0] : entry))
      .filter(Boolean);
    throw new Error(`搜索服务全部引擎无响应（${engines.join('、')}），请检查实例配置`);
  }
  return results;
}

/** 联网搜索工具：用聊天侧当前选中的配置执行；未选中或无配置时报错引导。 */
export async function webSearch(query: string, count = 5, freshness?: string) {
  // 离线模式：Agent 不联网。搜索结果会随请求发给模型服务商，搜网页就是把内容往外送。
  if (offlineMode()) throw new Error('当前处于离线模式，Agent 不再联网搜索');
  const config = readWebSearchConfig();
  if (!config)
    throw new Error(
      '尚未选择搜索服务：请在聊天输入框左下角选择，或在 设置 › 内置能力 的「网络」分组中配置',
    );
  const results =
    config.provider === 'brave'
      ? await searchBrave(query, count, freshness, config.apiKey)
      : config.provider === 'google'
        ? await searchGoogle(query, count, config.apiKey, config.cx)
        : config.provider === 'deepseek'
          ? await searchDeepSeek(query, count, config.apiKey)
          : await searchCustomEndpoint(query, config.url, config.headers);
  return { query, provider: config.provider, results: results.slice(0, count) };
}
