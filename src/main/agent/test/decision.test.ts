// 判断点：一次「只出一个标签」的请求换各候选的概率；判断不了就返回 null。
import { describe, expect, it, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({
  endpoint: '',
  model: '',
  apiKey: '',
  offline: false,
  enabled: true,
}));
vi.mock('../../settings/prefs', () => ({
  decisionEnabled: () => state.enabled,
  savedDecisionEndpoint: () => state.endpoint,
  savedDecisionModelId: () => state.model,
  savedDecisionApiKey: () => state.apiKey,
  savedOfflineMode: () => state.offline,
}));

import { decide } from '../decision';

function reply(body: unknown, ok = true): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status: ok ? 200 : 500 })),
  );
}

const logprobs = (tokens: { token: string; logprob: number }[]) => ({
  choices: [
    {
      message: { content: 'A' },
      logprobs: { content: [{ top_logprobs: tokens }] },
    },
  ],
});

beforeEach(() => {
  state.endpoint = 'http://127.0.0.1:8099/v1';
  state.model = 'judge';
  state.apiKey = '';
  state.offline = false;
  state.enabled = true;
  vi.unstubAllGlobals();
});

describe('判断点', () => {
  it('用户关掉总开关就不判断（配好的地址也不看）', async () => {
    state.enabled = false;
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    expect(await decide({ question: '通吗', options: ['通', '不通'], state: 'x' })).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('没配判断模型就不判断', async () => {
    state.endpoint = '';
    state.model = '';
    expect(await decide({ question: '通吗', options: ['通', '不通'], state: 'x' })).toBeNull();
  });

  it('从 logprobs 里取出各候选的概率，并选出最高的那项', async () => {
    reply(
      logprobs([
        { token: 'A', logprob: -0.2 },
        { token: 'B', logprob: -2.2 },
      ]),
    );
    const decision = await decide({
      question: '通吗',
      options: ['能连通', '连不通'],
      state: '地址：http://127.0.0.1:1/v1',
    });
    expect(decision?.choice).toBe('能连通');
    expect(decision?.probability).toBeGreaterThan(0.8);
    expect(decision?.probabilities).toHaveLength(2);
  });

  it('模型自己说的字母优先于概率最高项', async () => {
    reply({
      choices: [
        {
          message: { content: 'B' },
          logprobs: {
            content: [
              {
                top_logprobs: [
                  { token: 'A', logprob: -0.1 },
                  { token: 'B', logprob: -2 },
                ],
              },
            ],
          },
        },
      ],
    });
    const decision = await decide({
      question: '通吗',
      options: ['能连通', '连不通'],
      state: 'x',
    });
    expect(decision?.choice).toBe('连不通');
  });

  it('模型多说一句时取独立字母（Answer: B 不是 A）', async () => {
    reply({
      choices: [
        {
          message: { content: 'Answer: B' },
          logprobs: {
            content: [
              {
                top_logprobs: [
                  { token: 'A', logprob: -0.1 },
                  { token: 'B', logprob: -2 },
                ],
              },
            ],
          },
        },
      ],
    });
    const decision = await decide({
      question: '通吗',
      options: ['能连通', '连不通'],
      state: 'x',
    });
    expect(decision?.choice).toBe('连不通');
  });

  it('填了密钥就带上 Authorization', async () => {
    state.apiKey = 'sk-test';
    reply(logprobs([{ token: 'A', logprob: -0.1 }]));
    await decide({ question: '通吗', options: ['通', '不通'], state: 'x' });
    const headers = (vi.mocked(fetch).mock.calls[0]?.[1]?.headers ?? {}) as Record<string, string>;
    expect(headers.authorization).toBe('Bearer sk-test');
  });

  it('离线模式下不找云端判断服务（判断不了就照旧）', async () => {
    state.endpoint = 'https://api.example.com/v1';
    state.offline = true;
    reply(logprobs([{ token: 'A', logprob: -0.1 }]));
    expect(await decide({ question: '通吗', options: ['通', '不通'], state: 'x' })).toBeNull();
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it('离线模式下本机判断服务照旧判断', async () => {
    state.offline = true;
    reply(logprobs([{ token: 'A', logprob: -0.1 }]));
    const decision = await decide({ question: '通吗', options: ['通', '不通'], state: 'x' });
    expect(decision?.choice).toBe('通');
  });

  it('端点报错或没有 logprobs：一律判断不了（返回 null，调用方照旧）', async () => {
    reply({ error: 'boom' }, false);
    expect(await decide({ question: '通吗', options: ['通', '不通'], state: 'x' })).toBeNull();
    reply({ choices: [{ message: { content: 'A' } }] });
    expect(await decide({ question: '通吗', options: ['通', '不通'], state: 'x' })).toBeNull();
  });

  it('请求失败（连不上判断模型）也是 null', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('fetch failed');
      }),
    );
    expect(await decide({ question: '通吗', options: ['通', '不通'], state: 'x' })).toBeNull();
  });

  it('候选不足两个或太多都不判断', async () => {
    expect(await decide({ question: 'q', options: ['只有一个'], state: 'x' })).toBeNull();
    expect(
      await decide({ question: 'q', options: ['a', 'b', 'c', 'd', 'e', 'f'], state: 'x' }),
    ).toBeNull();
  });
});
