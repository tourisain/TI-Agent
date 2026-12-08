// 余额：按官方文档的字段取数字；取不到就如实说，绝不显示猜出来的数。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ offline: false }));
vi.mock('../offline', () => ({ offlineMode: () => state.offline }));

import { fetchBalances, readNumber } from '../balance';

type Provider = { id: string; name: string; baseUrl: string; apiKey: string };

function provider(id: string, baseUrl: string, apiKey = 'sk-test'): Provider {
  return { id, name: id, baseUrl, apiKey };
}

function respond(body: unknown, status = 200): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );
}

beforeEach(() => {
  state.offline = false;
  vi.unstubAllGlobals();
});

describe('readNumber', () => {
  it('按路径取数字，数组下标与数字字符串都认', () => {
    const body = {
      balance_infos: [{ total_balance: '49.58', currency: 'CNY' }],
      data: { balance: 3 },
    };
    expect(readNumber(body, 'balance_infos.0.total_balance')).toBe(49.58);
    expect(readNumber(body, 'data.balance')).toBe(3);
  });

  it('取不到、不是数字、半路断掉都返回 null（不返回 0 冒充）', () => {
    expect(readNumber({}, 'data.balance')).toBeNull();
    expect(readNumber({ data: { balance: 'abc' } }, 'data.balance')).toBeNull();
    expect(readNumber({ data: null }, 'data.balance.x')).toBeNull();
    expect(readNumber(null, 'data.balance')).toBeNull();
  });
});

describe('fetchBalances', () => {
  it('DeepSeek：读 balance_infos[0].total_balance，币种跟着响应走，地址按用户填的 baseUrl 推', async () => {
    respond({ balance_infos: [{ currency: 'CNY', total_balance: '49.58894' }] });
    const [view] = await fetchBalances([provider('d', 'https://api.deepseek.com/v1')]);
    expect(view).toMatchObject({ status: 'ok', balance: 49.58894, currency: 'CNY' });
    expect(vi.mocked(fetch).mock.calls[0]![0]).toBe('https://api.deepseek.com/user/balance');
  });

  it('Moonshot：读 data.available_balance', async () => {
    respond({ code: 0, status: true, data: { available_balance: 12.5, cash_balance: 2.5 } });
    const [view] = await fetchBalances([provider('m', 'https://api.moonshot.cn/v1')]);
    expect(view).toMatchObject({ status: 'ok', balance: 12.5, currency: 'CNY' });
  });

  it('OpenRouter：余额是总额度减已用量', async () => {
    respond({ data: { total_credits: 20, total_usage: 7.5 } });
    const [view] = await fetchBalances([provider('o', 'https://openrouter.ai/api/v1')]);
    expect(view).toMatchObject({ status: 'ok', balance: 12.5, currency: 'USD' });
  });

  it('智谱：字段对不上就报错并说出响应里到底有什么，不编数字', async () => {
    respond({ code: 200, msg: 'ok', result: { credits: 9 } });
    const [view] = await fetchBalances([
      provider('z', 'https://open.bigmodel.cn/api/coding/paas/v4'),
    ]);
    expect(view?.status).toBe('error');
    expect(view?.detail).toContain('没找到余额字段');
    expect(view?.detail).toContain('result');
    expect(view?.balance).toBeUndefined();
  });

  it('没有余额接口的服务商给出控制台地址；MiniMax 说明要 admin key', async () => {
    const views = await fetchBalances([
      provider('openai', 'https://api.openai.com/v1'),
      provider('minimax', 'https://api.minimaxi.com/v1'),
    ]);
    expect(views[0]).toMatchObject({ status: 'unsupported' });
    expect(views[0]?.detail).toContain('platform.openai.com/usage');
    expect(views[1]?.detail).toContain('admin key');
  });

  it('离线模式不联网；没填 key 直接说；HTTP 失败算 error', async () => {
    state.offline = true;
    expect(await fetchBalances([provider('d', 'https://api.deepseek.com')])).toEqual([
      expect.objectContaining({ status: 'offline' }),
    ]);
    state.offline = false;
    const noKey = await fetchBalances([provider('d', 'https://api.deepseek.com', '')]);
    expect(noKey[0]?.detail).toContain('API Key');
    respond({ error: 'boom' }, 500);
    const failed = await fetchBalances([provider('d', 'https://api.deepseek.com')]);
    expect(failed[0]).toMatchObject({ status: 'error' });
    expect(failed[0]?.detail).toContain('500');
  });
});
