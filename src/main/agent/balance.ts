// 余额：只接官方文档里写明的接口；其余明确说「去哪看」，不猜字段名。
//
// 一条规矩贯穿本文件：**宁可报「查不到」，也不显示一个猜出来的数字。** 余额是钱，
// 猜错一次比查不到糟得多。所以字段名一律按候选路径取，取不到就把实际顶层字段报出来。
import { offlineMode } from './offline';
import type { BalanceView } from '../../shared/usage';

/** 余额查询最多等多久：这是设置页里的一个数字，不该让人等。 */
const BALANCE_TIMEOUT_MS = 5000;

export interface BalanceProvider {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
}

/**
 * 一家服务商的余额接口（地址与字段都取自官方文档，见条目上的注释）。
 *
 * fields 是候选路径，按序取第一个能读成数字的。
 */
interface BalanceEndpoint {
  /** 主机名后缀：也匹配指向它的反向代理。 */
  host: string;
  /** 固定地址；DeepSeek 例外，它按用户填的 baseUrl 推（见 fetchBalances）。 */
  url: string;
  fields: string[];
  currency: string;
}

const ENDPOINTS: readonly BalanceEndpoint[] = [
  // DeepSeek：GET /user/balance → balance_infos[0].total_balance（官方文档「查询余额」）
  { host: 'api.deepseek.com', url: '', fields: ['balance_infos.0.total_balance'], currency: 'CNY' },
  // Moonshot / Kimi：GET /v1/users/me/balance → data.available_balance（官方文档「查询余额」）
  {
    host: 'api.moonshot.cn',
    url: 'https://api.moonshot.cn/v1/users/me/balance',
    fields: ['data.available_balance'],
    currency: 'CNY',
  },
  // 智谱开放平台：GET /api/paas/v4/users/me/balance（经典余额接口）。
  // 官方文档没公开到能取字段的程度，按常见三种试；都对不上就如实报字段名，不编数字。
  // 注：GLM Coding Plan 用户走套餐，这里通常是 0。
  {
    host: 'open.bigmodel.cn',
    url: 'https://open.bigmodel.cn/api/paas/v4/users/me/balance',
    fields: ['data.balance', 'data.available_balance', 'data.total_balance'],
    currency: 'CNY',
  },
];

/**
 * 没有公开余额接口的服务商：给控制台地址，别让人自己猜去哪看。
 *
 * OpenAI 早已下线 credit_grants，Anthropic / Gemini / 各家云平台都只在控制台给账单。
 */
const CONSOLE: Readonly<Record<string, string>> = {
  'api.openai.com': 'https://platform.openai.com/usage',
  'api.anthropic.com': 'https://console.anthropic.com/settings/billing',
  'generativelanguage.googleapis.com': 'https://aistudio.google.com/',
  'api.siliconflow.cn': 'https://cloud.siliconflow.cn/account/charge',
  'dashscope.aliyuncs.com': 'https://bailian.console.aliyun.com/',
  'ark.cn-beijing.volces.com': 'https://console.volcengine.com/ark',
  'qianfan.baidubce.com': 'https://console.bce.baidu.com/qianfan',
  'api.x.ai': 'https://console.x.ai/',
  'api.groq.com': 'https://console.groq.com/settings/billing',
  'api.together.xyz': 'https://api.together.xyz/settings/billing',
  'api.minimaxi.com': 'https://platform.minimaxi.com/',
  'api.minimax.io': 'https://platform.minimax.io/',
};

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

async function fetchJson(url: string, apiKey: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' },
    signal: AbortSignal.timeout(BALANCE_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** DeepSeek 的余额接口挂在根路径上（不是 /v1 下），且要按用户填的地址推。 */
function serviceRoot(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
}

/** 按 'a.b.0.c' 取值；数字与数字字符串都认，其余一律当没有。 */
export function readNumber(body: unknown, path: string): number | null {
  const value = readAt(body, path);
  const number = typeof value === 'string' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? number : null;
}

/** 同上，但取字符串（DeepSeek 的 currency 在响应里）。 */
function readString(body: unknown, path: string): string | null {
  const value = readAt(body, path);
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function readAt(body: unknown, path: string): unknown {
  let current: unknown = body;
  for (const key of path.split('.')) {
    if (current === null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

/** 顶层字段名：取不到余额时据此说清「响应里到底有什么」。 */
function topKeys(body: unknown): string {
  if (!body || typeof body !== 'object') return '非对象响应';
  return (
    Object.keys(body as Record<string, unknown>)
      .slice(0, 8)
      .join(', ') || '空对象'
  );
}

function endpointFor(host: string): BalanceEndpoint | undefined {
  return ENDPOINTS.find((item) => host === item.host || host.endsWith(`.${item.host}`));
}

/** 逐个服务商查余额：能查的给数字，不能查的说清楚为什么、去哪看。 */
export async function fetchBalances(providers: BalanceProvider[]): Promise<BalanceView[]> {
  if (offlineMode())
    return providers.map((provider) => ({
      providerId: provider.id,
      name: provider.name,
      status: 'offline' as const,
      detail: '离线模式，未查询余额。',
    }));
  const results: BalanceView[] = [];
  for (const provider of providers) {
    if (!provider.apiKey) {
      results.push({
        providerId: provider.id,
        name: provider.name,
        status: 'error',
        detail: '这个服务商没填 API Key。',
      });
      continue;
    }
    const host = hostOf(provider.baseUrl);
    try {
      // OpenRouter 没有「余额」字段，只有总额度与已用量：相减才是余额。
      if (host === 'openrouter.ai' || host.endsWith('.openrouter.ai')) {
        const body = (await fetchJson('https://openrouter.ai/api/v1/credits', provider.apiKey)) as {
          data?: { total_credits?: number; total_usage?: number };
        };
        const data = body.data;
        if (!data || typeof data.total_credits !== 'number') throw new Error('返回里没有余额信息');
        results.push({
          providerId: provider.id,
          name: provider.name,
          status: 'ok',
          balance: data.total_credits - (data.total_usage ?? 0),
          currency: 'USD',
        });
        continue;
      }
      const endpoint = endpointFor(host);
      if (endpoint) {
        const url =
          endpoint.host === 'api.deepseek.com'
            ? `${serviceRoot(provider.baseUrl)}/user/balance`
            : endpoint.url;
        const body = await fetchJson(url, provider.apiKey);
        let balance: number | null = null;
        for (const field of endpoint.fields) {
          balance = readNumber(body, field);
          if (balance !== null) break;
        }
        if (balance === null)
          throw new Error(`接口有响应但没找到余额字段（顶层：${topKeys(body)}）`);
        results.push({
          providerId: provider.id,
          name: provider.name,
          status: 'ok',
          balance,
          // DeepSeek 会在响应里带币种；没带就用该接口的默认值。
          currency: readString(body, 'balance_infos.0.currency') ?? endpoint.currency,
        });
        continue;
      }
      // MiniMax 的余额接口确实存在（GET /v1/account/balance），但只认管理密钥（admin key）：
      // 这里配的是模型用的 key，去撞只会拿到 401，所以直接说清楚。
      if (host.endsWith('minimaxi.com') || host.endsWith('minimax.io')) {
        results.push({
          providerId: provider.id,
          name: provider.name,
          status: 'unsupported',
          detail:
            'MiniMax 的余额接口只认管理密钥（admin key），模型 API Key 查不到；请到控制台看。',
        });
        continue;
      }
      const consoleUrl = CONSOLE[host];
      results.push({
        providerId: provider.id,
        name: provider.name,
        status: 'unsupported',
        detail: consoleUrl
          ? `该服务商没有开放的余额接口，请到 ${consoleUrl} 查看。`
          : `${host || '该服务商'} 没有开放的余额接口，请到它的控制台查看。`,
      });
    } catch (error) {
      results.push({
        providerId: provider.id,
        name: provider.name,
        status: 'error',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return results;
}
