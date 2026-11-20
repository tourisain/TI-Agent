// 提示词缓存：端点认 Anthropic 风格 cache_control 时，注册给内核的模型要带上这个标志；
// 不认的端点收到缓存断点会直接报错，所以默认不发。
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ root: '' }));

vi.mock('electron', () => ({
  app: { getPath: () => state.root, getVersion: () => '0.0.0' },
}));

import { resolveModel } from '../pi';

beforeAll(() => {
  state.root = mkdtempSync(join(tmpdir(), 'tiAgent-pi-cache-'));
});

function provider(cacheControl?: boolean) {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'test',
    baseUrl: 'https://api.example.com/v1',
    apiKey: 'test-only',
    models: ['m1'],
    presetId: null,
    enabled: true,
    ...(cacheControl === undefined ? {} : { cacheControl }),
  };
}

it('端点开了提示词缓存时，模型带上 Anthropic 风格缓存断点标志', async () => {
  const { model } = await resolveModel({
    provider: provider(true),
    model: 'm1',
    effort: null,
  });
  expect(model.compat?.cacheControlFormat).toBe('anthropic');
});

it('默认不发缓存断点', async () => {
  const { model } = await resolveModel({ provider: provider(), model: 'm1', effort: null });
  expect(model.compat?.cacheControlFormat).toBeUndefined();
});
