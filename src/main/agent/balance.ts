// 余额：只有开放余额接口的服务商能查；其余明确说「未提供」，不猜字段名。
//
// 余额接口各家形状不同而且会变，所以只认两家能确证的：
// DeepSeek 的 GET /user/balance 与 OpenRouter 的 GET /api/v1/credits。
// 密钥只在这里用一次，不进日志、不回渲染层。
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

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname;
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

/** DeepSeek 的余额接口挂在根路径上（不是 /v1 下）。 */
function serviceRoot(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
}

/** 逐个服务商查余额：能查的给数字，不能查的说清楚为什么。 */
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
      if (host.endsWith('api.deepseek.com')) {
        const body = (await fetchJson(
          `${serviceRoot(provider.baseUrl)}/user/balance`,
          provider.apiKey,
        )) as {
          balance_infos?: { currency?: string; total_balance?: string }[];
        };
        const first = body.balance_infos?.[0];
        if (!first) throw new Error('返回里没有余额信息');
        results.push({
          providerId: provider.id,
          name: provider.name,
          status: 'ok',
          balance: Number(first.total_balance ?? 0),
          currency: first.currency ?? 'CNY',
        });
        continue;
      }
      if (host.endsWith('openrouter.ai')) {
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
      // MiniMax 的余额接口确实存在（GET /v1/account/balance，实测路由在、认证 401），
      // 但它只认「管理密钥」（admin key）；这里配的是模型用的 key，去撞也只会拿到 401，
      // 所以直接说清楚，让人去控制台看，而不是给一句「未提供」。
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
      results.push({
        providerId: provider.id,
        name: provider.name,
        status: 'unsupported',
        detail: `${host || '该服务商'} 没有开放的余额接口，请到它的控制台查看。`,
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
