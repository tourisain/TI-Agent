// 语音转写与润色：服务商那条路 + 退回 Windows 自带识别 + 转写后的 AI 润色。
import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  /** 假的服务商；每个用例组重建一份，免得上一组把它改空。 */
  provider: {
    id: 'p1',
    name: 'P',
    baseUrl: 'http://127.0.0.1:9/v1',
    apiKey: 'k',
    models: ['gpt-4o-mini'],
    enabled: true,
  },
  providers: [] as {
    id: string;
    name: string;
    baseUrl: string;
    apiKey: string;
    models: string[];
    enabled: boolean;
  }[],
  windows: { text: '', error: undefined as string | undefined },
  /** 假设置里的「转写服务地址」：填了就只用它转写。 */
  endpoint: '',
  reply: { status: 200, payload: { text: '转写成功' } as unknown },
  chat: {
    status: 200,
    payload: { choices: [{ message: { content: '润色后的文字' } }] } as unknown,
  },
  polish: { mode: 'off' as string, style: '', dictionary: '' },
}));

vi.mock('../database', () => ({
  getDatabase: () => ({ prepare: () => ({ get: () => undefined }) }),
}));
vi.mock('./providers', () => ({ usableLlmProviders: () => state.providers }));
vi.mock('../settings/prefs', () => ({
  savedVoiceModel: () => 'whisper-1',
  savedVoiceEndpoint: () => state.endpoint,
  savedVoicePolishMode: () => state.polish.mode,
  savedVoiceStyle: () => state.polish.style,
  savedVoiceDictionary: () => state.polish.dictionary,
}));
vi.mock('./windows-asr', () => ({
  windowsRecognize: async () => ({ text: state.windows.text, error: state.windows.error }),
}));

import { polishPrompt, transcribeVoice } from './voice';

describe('语音转写', () => {
  let server: Server;
  let requests: { url: string; body: string }[] = [];

  beforeEach(async () => {
    state.windows = { text: '', error: undefined };
    state.reply = { status: 200, payload: { text: '转写成功' } };
    state.chat = {
      status: 200,
      payload: { choices: [{ message: { content: '润色后的文字' } }] },
    };
    state.providers = [{ ...state.provider }];
    state.polish = { mode: 'off', style: '', dictionary: '' };
    requests = [];
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk) => chunks.push(chunk as Buffer));
      request.on('end', () => {
        const url = request.url ?? '';
        requests.push({ url, body: Buffer.concat(chunks).toString('utf8') });
        const reply = (url.includes('/chat/completions') ? state.chat : state.reply) as {
          status: number;
          payload: unknown;
        };
        response.writeHead(reply.status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(reply.payload));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    state.providers[0]!.baseUrl = `http://127.0.0.1:${port}/v1`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const audio = new Uint8Array([1, 2, 3, 4]).buffer;

  it('服务商那条路：multipart 上传 WAV，返回 text', async () => {
    const result = await transcribeVoice('s1', audio);
    expect(result).toEqual({ text: '转写成功', engine: 'provider' });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.url).toBe('/v1/audio/transcriptions');
    expect(requests[0]!.body).toContain('name="model"');
    expect(requests[0]!.body).toContain('whisper-1');
    expect(requests[0]!.body).toContain('name="file"');
    expect(requests[0]!.body).toContain('filename="voice.wav"');
  });

  it('服务商不支持转写时退回 Windows 自带识别，并说清原因', async () => {
    state.windows = { text: '自己认出的话', error: undefined };
    state.reply = { status: 404, payload: { error: 'not found' } };

    const result = await transcribeVoice('s1', audio);
    expect(result.engine).toBe('windows');
    expect(result.text).toBe('自己认出的话');
    expect(result.note).toContain('HTTP 404');
  });

  it('两边都不行时把两个原因都说清楚', async () => {
    state.windows = { text: '', error: '这台机器的 Windows 自带语音识别用不了' };
    state.reply = { status: 500, payload: { error: 'boom' } };

    await expect(transcribeVoice('s1', audio)).rejects.toThrow(/HTTP 500/);
    await expect(transcribeVoice('s1', audio)).rejects.toThrow(/Windows 自带识别也没认出内容/);
  });

  it('词典热词：转写请求带上热词', async () => {
    state.polish = { mode: 'off', style: '', dictionary: 'TI Agent\nPi Coding Agent' };
    await transcribeVoice('s1', audio);
    expect(requests[0]!.body).toContain('name="prompt"');
    expect(requests[0]!.body).toContain('TI Agent');
  });
});

describe('本地转写服务（填了「转写服务地址」）', () => {
  let server: Server;
  let requests: { url: string; body: string; auth: string | undefined }[] = [];

  beforeEach(async () => {
    state.windows = { text: '', error: undefined };
    state.providers = [{ ...state.provider }];
    state.polish = { mode: 'off', style: '', dictionary: '' };
    state.endpoint = '';
    requests = [];
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk) => chunks.push(chunk as Buffer));
      request.on('end', () => {
        const url = request.url ?? '';
        requests.push({
          url,
          body: Buffer.concat(chunks).toString('utf8'),
          auth: request.headers.authorization,
        });
        // whisper.cpp 的形状：只有 /inference 认，其它路径一律 404。
        const ok = url === '/inference';
        response.writeHead(ok ? 200 : 404, { 'content-type': 'application/json' });
        response.end(JSON.stringify(ok ? { text: '本机转写的内容' } : { error: 'not found' }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    state.providers[0]!.baseUrl = `http://127.0.0.1:${port}/v1`;
    state.endpoint = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    state.endpoint = '';
    await new Promise((resolve) => server.close(resolve));
  });

  const audio = new Uint8Array([1, 2, 3, 4]).buffer;

  it('whisper.cpp 的 /inference 也能转写：OpenAI 兼容路径不通就换它', async () => {
    const result = await transcribeVoice('s1', audio);
    expect(result).toMatchObject({ text: '本机转写的内容', engine: 'provider' });
    expect(requests.map(({ url }) => url)).toEqual([
      '/v1/audio/transcriptions',
      '/audio/transcriptions',
      '/inference',
    ]);
  });

  it('转写地址优先于聊天服务商，且不带鉴权头', async () => {
    await transcribeVoice('s1', audio);
    // 密钥只发给聊天服务商那份地址，不跟着音频跑到别处去。
    expect(requests.every(({ auth }) => auth === undefined)).toBe(true);
  });

  it('没配聊天服务商时也能用转写地址转写', async () => {
    state.providers = [];
    const result = await transcribeVoice('s1', audio);
    expect(result.text).toBe('本机转写的内容');
  });

  it('转写服务失败时退回 Windows 自带识别，并说清原因', async () => {
    state.endpoint = 'http://127.0.0.1:1';
    state.windows = { text: 'Windows 认出的话', error: undefined };
    const result = await transcribeVoice('s1', audio);
    expect(result.engine).toBe('windows');
    expect(result.note).toContain('转写服务失败');
  });
});

describe('语音润色', () => {
  let server: Server;
  let requests: { url: string; body: string }[] = [];

  beforeEach(async () => {
    state.windows = { text: '', error: undefined };
    state.reply = { status: 200, payload: { text: '那个这个我们先测一下接口然后再看' } };
    state.chat = {
      status: 200,
      payload: { choices: [{ message: { content: '先测接口，然后再看。' } }] },
    };
    state.polish = { mode: 'light', style: '', dictionary: '' };
    state.providers = [{ ...state.provider }];
    requests = [];
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk) => chunks.push(chunk as Buffer));
      request.on('end', () => {
        const url = request.url ?? '';
        requests.push({ url, body: Buffer.concat(chunks).toString('utf8') });
        const reply = (url.includes('/chat/completions') ? state.chat : state.reply) as {
          status: number;
          payload: unknown;
        };
        response.writeHead(reply.status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(reply.payload));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    state.providers[0]!.baseUrl = `http://127.0.0.1:${port}/v1`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const audio = new Uint8Array([1, 2, 3, 4]).buffer;

  it('润色关闭时不多发一次请求', async () => {
    state.polish = { mode: 'off', style: '', dictionary: '' };
    const result = await transcribeVoice('s1', audio);
    expect(requests).toHaveLength(1);
    expect(result.text).toBe('那个这个我们先测一下接口然后再看');
    expect(result.polished).toBeUndefined();
  });

  it('润色开启：转写结果交给模型整理，返回整理后的文字', async () => {
    const result = await transcribeVoice('s1', audio);
    expect(requests).toHaveLength(2);
    expect(requests[1]!.url).toBe('/v1/chat/completions');
    expect(requests[1]!.body).toContain('那个这个我们先测一下接口然后再看');
    expect(result.text).toBe('先测接口，然后再看。');
    expect(result.polished).toBe(true);
  });

  it('润色失败就用原文，并说明原因', async () => {
    state.chat = { status: 500, payload: { error: 'boom' } };
    const result = await transcribeVoice('s1', audio);
    expect(result.text).toBe('那个这个我们先测一下接口然后再看');
    expect(result.note).toContain('润色失败');
  });

  it('提示词里带上模式要求、自定义风格与词典热词', () => {
    const prompt = polishPrompt('prompt', '中文标点，不要 emoji', 'TI Agent\nPi Coding Agent');
    expect(prompt).toContain('提示词');
    expect(prompt).toContain('中文标点，不要 emoji');
    expect(prompt).toContain('TI Agent');
    expect(prompt).toContain('不要回答');
  });
});
