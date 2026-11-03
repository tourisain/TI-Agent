// 语音转写：服务商那条路 + 退回 Windows 自带识别。
import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  providers: [
    {
      id: 'p1',
      name: 'P',
      baseUrl: 'http://127.0.0.1:9/v1',
      apiKey: 'k',
      models: [],
      enabled: true,
    },
  ],
  windows: { text: '', error: undefined as string | undefined },
  reply: { status: 200, payload: { text: '转写成功' } as unknown },
}));

vi.mock('../database', () => ({
  getDatabase: () => ({ prepare: () => ({ get: () => undefined }) }),
}));
vi.mock('./providers', () => ({ usableLlmProviders: () => state.providers }));
vi.mock('../settings/prefs', () => ({ savedVoiceModel: () => 'whisper-1' }));
vi.mock('./windows-asr', () => ({
  windowsRecognize: async () => ({ text: state.windows.text, error: state.windows.error }),
}));

import { transcribeVoice } from './voice';

describe('语音转写', () => {
  let server: Server;
  let requests: { url: string; body: string }[] = [];

  beforeEach(async () => {
    state.windows = { text: '', error: undefined };
    state.reply = { status: 200, payload: { text: '转写成功' } };
    requests = [];
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk) => chunks.push(chunk as Buffer));
      request.on('end', () => {
        requests.push({ url: request.url ?? '', body: Buffer.concat(chunks).toString('utf8') });
        const reply = state.reply as { status: number; payload: unknown };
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
});
