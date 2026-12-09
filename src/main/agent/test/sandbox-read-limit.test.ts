// read 的字节上限：整篇读进主进程内存，读一个几 GB 的日志会把整个应用拖垮（不是一条工具错误）。
import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const state = vi.hoisted(() => ({ root: '' }));
vi.mock('electron', () => ({ app: { getPath: () => state.root } }));
vi.mock('../../settings/prefs', () => ({
  experimentEnabled: () => false,
  readSetting: () => undefined,
  writeSetting: () => undefined,
  savedSandboxTier: () => 'unrestricted',
}));

import { sandboxReadOperations } from '../sandbox';

describe('read 的字节上限', () => {
  it('超过 8 MB 就明说分段读；正常文件照旧读出来', async () => {
    state.root = mkdtempSync(join(tmpdir(), 'tiAgent-read-limit-'));
    const ops = sandboxReadOperations({ cwd: state.root, tier: 'unrestricted' });

    // 稀疏文件：不用真的分配 8 MB 内存就能得到一个大 size。
    const big = join(state.root, 'big.log');
    writeFileSync(big, '');
    truncateSync(big, 9 * 1024 * 1024);
    await expect(ops.readFile(big)).rejects.toThrow('超过单次读取上限');

    const small = join(state.root, 'small.txt');
    writeFileSync(small, 'hello');
    expect((await ops.readFile(small)).toString()).toBe('hello');

    // 文件不存在仍按缺页处理，不是被上限拦住。
    await expect(ops.readFile(join(state.root, 'gone.txt'))).rejects.not.toThrow(
      '超过单次读取上限',
    );
    rmSync(state.root, { recursive: true, force: true });
  });
});
