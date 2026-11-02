// @vitest-environment node
// grep / find / ls 的路径守卫：内核默认实现只把路径解析到会话目录，不查允许根 ——
// 工作区档下 read 越界被拦，grep 越界却不拦。
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp' },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(text, 'utf8'),
    decryptString: (data: Buffer) => data.toString('utf8'),
  },
}));

import { guardPathTool, type SandboxContext } from '../sandbox';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';

const roots = ['D:\\work\\项目'];

function context(): SandboxContext {
  return { cwd: 'D:\\work\\项目', tier: 'workspace', roots } as unknown as SandboxContext;
}

function tool(name: string): ToolDefinition {
  return {
    name,
    label: name,
    description: '',
    parameters: {},
    execute: async () => ({ content: [{ type: 'text', text: 'ok' }], details: undefined }),
  } as unknown as ToolDefinition;
}

describe('grep/find/ls 的路径守卫', () => {
  it('允许目录之外的路径被拦下', async () => {
    const guarded = guardPathTool(tool('grep'), context());
    const result = (await guarded.execute(
      'call-1',
      { pattern: 'x', path: 'C:\\Windows' },
      undefined,
      undefined,
      {} as never,
    )) as {
      content: { text: string }[];
    };
    expect(result.content[0]?.text).toContain('拦截');
  });

  it('允许目录之内的路径照常执行', async () => {
    const guarded = guardPathTool(tool('grep'), context());
    const result = (await guarded.execute(
      'call-1',
      { pattern: 'x', path: 'src' },
      undefined,
      undefined,
      {} as never,
    )) as {
      content: { text: string }[];
    };
    expect(result.content[0]?.text).toBe('ok');
  });

  it('没给路径就不判定（默认是当前目录）', async () => {
    const guarded = guardPathTool(tool('find'), context());
    const result = (await guarded.execute(
      'call-1',
      { pattern: 'x' },
      undefined,
      undefined,
      {} as never,
    )) as {
      content: { text: string }[];
    };
    expect(result.content[0]?.text).toBe('ok');
  });
});
