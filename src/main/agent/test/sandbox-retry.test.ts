// 重试预算：同一个被拒的命令不原样重试（预算 1），第二次直接要求换个做法。
// 单独成文件：它要自己 mock 授权闸门依赖的设置读取，不与 sandbox.test.ts 的夹具混在一起。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const root = mkdtempSync(join(tmpdir(), 'tiAgent-retry-'));
vi.mock('electron', () => ({ app: { getPath: () => root } }));
// 授权档位默认「智能授权」：只读命令直接放行，写类命令才要问。
const settings = vi.hoisted(() => new Map<string, string>());
vi.mock('../../settings/prefs', () => ({
  experimentEnabled: () => true,
  readSetting: (key: string) => settings.get(key),
  writeSetting: (key: string, value: string) => {
    settings.set(key, value);
  },
  savedSandboxTier: () => 'workspace',
}));

import { sandboxBashOperations } from '../sandbox';

const cwd = join(root, 'project');

beforeEach(() => {
  settings.clear();
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('重试预算', () => {
  const base = { exec: async () => ({ exitCode: 0 }) };
  const operations = (tier: 'read-only' | 'workspace') =>
    sandboxBashOperations(base as never, { cwd, tier, sessionId: 's1' });

  it('同一个被拒的命令不原样重试：第二次直接要求换做法', async () => {
    await expect(
      operations('read-only').exec('npm install left-pad', cwd, { onData: () => {} }),
    ).rejects.toThrow('拦截');
    await expect(
      operations('read-only').exec('npm install left-pad', cwd, { onData: () => {} }),
    ).rejects.toThrow('刚被拒过');
  });

  it('拒绝理由里带上允许的目录，模型能自己改对', async () => {
    const decision = operations('workspace');
    await expect(
      decision.exec('cp a.txt C:/Windows/evil.txt', cwd, { onData: () => {} }),
    ).rejects.toThrow(/允许的目录只有/);
  });

  it('放行过的命令不留拒绝记录', async () => {
    await expect(
      operations('read-only').exec('ls -la', cwd, { onData: () => {} }),
    ).resolves.toBeTruthy();
    await expect(
      operations('read-only').exec('ls -la', cwd, { onData: () => {} }),
    ).resolves.toBeTruthy();
  });
});
