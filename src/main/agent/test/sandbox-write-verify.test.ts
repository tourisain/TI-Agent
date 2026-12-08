// 写入失败但已落盘：按磁盘事实判定成功，不制造假失败（假失败会触发重试或回滚）。
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ failAfterWrite: false }));

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() } }));

// 模拟「内容已写进磁盘，但收尾阶段报错」（超时被打断、rename 后的 chmod 失败等）。
vi.mock('../atomic-write', async () => {
  const { writeFileSync } = await import('node:fs');
  return {
    writeFileAtomic: async (path: string, content: string) => {
      writeFileSync(path, content, 'utf8');
      if (state.failAfterWrite) throw new Error('EPERM 收尾失败');
    },
  };
});

vi.mock('../approval', () => ({ confirmAction: async () => {} }));
vi.mock('../syntax-check', () => ({
  precheck: async () => ({ syntax: { reliable: false, message: null }, paths: [] }),
  describePathProblems: () => '',
}));
vi.mock('../session-stats', () => ({ countGap: () => {} }));

import { sandboxWriteOperations } from '../sandbox';

const context = () =>
  ({
    tier: 'workspace',
    cwd: dir,
    roots: [dir],
    sessionId: 's1',
  }) as unknown as Parameters<typeof sandboxWriteOperations>[0];

let dir = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tiAgent-write-verify-'));
  state.failAfterWrite = false;
});

afterEach(() => rmSync(dir, { force: true, recursive: true }));

describe('写入失败后的磁盘复核', () => {
  it('内容其实已落盘：不当成失败', async () => {
    const file = join(dir, 'a.txt');
    state.failAfterWrite = true;
    await expect(
      sandboxWriteOperations(context()).writeFile(file, 'hello'),
    ).resolves.toBeUndefined();
    expect(readFileSync(file, 'utf8')).toBe('hello');
  });

  it('磁盘内容对不上：照旧抛错（真的没写成功）', async () => {
    const file = join(dir, 'b.txt');
    const ops = sandboxWriteOperations(context());
    // 让写入抛错且不落盘：直接用不存在的目录触发。
    await expect(ops.writeFile(join(dir, 'missing-dir', 'c.txt'), 'x')).rejects.toThrow();
    expect(() => readFileSync(file, 'utf8')).toThrow();
  });

  it('正常写入不抛错', async () => {
    const file = join(dir, 'd.txt');
    await expect(sandboxWriteOperations(context()).writeFile(file, 'ok')).resolves.toBeUndefined();
    expect(readFileSync(file, 'utf8')).toBe('ok');
  });
});
