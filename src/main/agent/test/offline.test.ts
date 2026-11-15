// 离线模式：Agent 不再与公网上的服务通信 —— 云端提供商整个不参与，联网工具直接拒绝。
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  offline: false,
  providers: [] as {
    id: string;
    name: string;
    baseUrl: string;
    apiKey: string;
    models: string[];
    enabled: boolean;
  }[],
}));

const root = mkdtempSync(join(tmpdir(), 'tiAgent-offline-'));

vi.mock('electron', () => ({ app: { getPath: () => root } }));
vi.mock('../../database', () => ({
  getDatabase: () => ({ prepare: () => ({ get: () => undefined }) }),
}));
vi.mock('../../settings/prefs', () => ({ savedOfflineMode: () => state.offline }));
vi.mock('../../credentials', () => ({
  CredentialDecryptionError: class extends Error {},
  loadLlmConfig: () => ({ providers: state.providers }),
  saveLlmConfig: () => undefined,
}));

import { usableLlmProviders } from '../providers';
import { assertLocalEndpoint } from '../offline';
import { webSearch } from '../web-search';

const cloud = {
  id: 'cloud',
  name: '云端',
  baseUrl: 'https://api.example.com/v1',
  apiKey: 'key',
  models: ['m'],
  enabled: true,
};
const local = {
  id: 'local',
  name: '本机',
  baseUrl: 'http://127.0.0.1:9931/v1',
  apiKey: '',
  models: ['m'],
  enabled: true,
};

describe('离线模式', () => {
  beforeEach(() => {
    state.offline = false;
    state.providers = [cloud, local];
  });

  it('在线时本机与云端提供商都能用', () => {
    expect(usableLlmProviders().map(({ id }) => id)).toEqual(['cloud', 'local']);
  });

  it('离线时云端提供商整个不参与：本机端点照旧', () => {
    state.offline = true;
    expect(usableLlmProviders().map(({ id }) => id)).toEqual(['local']);
  });

  it('离线时云端地址一律拒绝，本机地址放行，并说清为什么', () => {
    state.offline = true;
    expect(() => assertLocalEndpoint('https://api.example.com/v1', '语义召回')).toThrow(
      '离线模式下语义召回只能用本机地址',
    );
    expect(() => assertLocalEndpoint('http://127.0.0.1:9931', '语义召回')).not.toThrow();
    state.offline = false;
    expect(() => assertLocalEndpoint('https://api.example.com/v1', '语义召回')).not.toThrow();
  });

  it('离线时联网搜索直接拒绝', async () => {
    state.offline = true;
    await expect(webSearch('离线')).rejects.toThrow('离线模式');
    state.offline = false;
    // 未配置搜索服务时报的是配置问题，不是离线 —— 两种错别混成一种。
    await expect(webSearch('离线')).rejects.toThrow('尚未选择搜索服务');
  });
});
