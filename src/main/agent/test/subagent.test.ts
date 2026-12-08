// 子智能体：只读、结构化交接、超时与失败、工具禁用与防递归。
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface FakeMessage {
  role: string;
  content: string | { type: string; text?: string }[];
  stopReason?: string;
  errorMessage?: string;
}

const state = vi.hoisted(() => ({
  openPiSession: vi.fn(),
  prompt: vi.fn(),
  abort: vi.fn(async () => {}),
  dispose: vi.fn(async () => {}),
  messages: [] as FakeMessage[],
  sessionFile: '',
  passed: undefined as Record<string, unknown> | undefined,
  customTools: [] as { name: string }[],
}));

vi.mock('../pi', () => ({
  piSessionsDir: () => '',
  openPiSession: (input: Record<string, unknown>) => {
    state.passed = input;
    return Promise.resolve({
      messages: state.messages,
      sessionFile: state.sessionFile,
      prompt: state.prompt,
      abort: state.abort,
      dispose: state.dispose,
    });
  },
}));
vi.mock('../environment', () => ({
  agentEnvironment: () => ({
    sessionOptions: async () => ({
      appendSystemPrompt: ['ti 命令说明'],
      disabledTools: [],
      customTools: state.customTools,
    }),
  }),
}));

import { createSubagentTool } from '../subagent';

const context = {
  cwd: 'C:/work',
  selection: { provider: {}, model: 'm', effort: null } as never,
  projectId: null,
  sessionId: 's-1',
};

async function run(task = '查一下配置怎么读') {
  const tool = createSubagentTool(context);
  const result = await tool.execute('call-1', { task }, undefined, undefined, {} as never);
  const payload = result.content?.[0];
  return {
    raw: result,
    handoff: JSON.parse((payload?.type === 'text' ? payload.text : '{}') ?? '{}') as {
      status: string;
      output: string;
      reason?: string;
    },
  };
}

beforeEach(() => {
  state.messages = [];
  state.passed = undefined;
  state.customTools = [];
  state.prompt.mockReset().mockResolvedValue(undefined);
  state.abort.mockClear();
  state.dispose.mockClear();
});

describe('子智能体', () => {
  it('跑完把结论结构化交回主会话', async () => {
    state.messages = [
      { role: 'user', content: '查一下配置怎么读' },
      { role: 'assistant', content: [{ type: 'text', text: '配置在 src/config.ts 读取。' }] },
    ];
    const { handoff } = await run();
    expect(handoff.status).toBe('completed');
    expect(handoff.output).toContain('src/config.ts');
  });

  it('只读：子会话禁掉 write 与 edit', async () => {
    await run();
    expect(state.passed?.disabledTools).toEqual(expect.arrayContaining(['write', 'edit']));
  });

  it('防递归：子代理手里没有 subagent 工具', async () => {
    state.customTools = [{ name: 'subagent' }, { name: 'web_fetch' }];
    await run();
    const tools = state.passed?.customTools as { name: string }[];
    expect(tools.map((tool) => tool.name)).toEqual(['web_fetch']);
  });

  it('子代理的提示词说清它只读不改', async () => {
    await run();
    const prompts = state.passed?.appendSystemPrompt as string[];
    expect(prompts.join('\n')).toContain('只读不改');
  });

  it('子代理拿不到会写数据的 ti 命令桥', async () => {
    await run();
    expect(state.passed?.commandPrefix).toBeUndefined();
  });

  it('结论过长会被截断', async () => {
    state.messages = [{ role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(9000) }] }];
    const { handoff } = await run();
    expect(handoff.output.length).toBeLessThan(9000);
    expect(handoff.output).toContain('已截断');
  });

  it('子代理报错时如实说明原因', async () => {
    state.messages = [
      { role: 'assistant', content: [], stopReason: 'error', errorMessage: '模型服务不可用' },
    ];
    const { handoff } = await run();
    expect(handoff.status).toBe('failed');
    expect(handoff.reason).toContain('模型服务不可用');
  });

  it('跑完就释放子会话', async () => {
    state.messages = [{ role: 'assistant', content: [{ type: 'text', text: '好了' }] }];
    await run();
    expect(state.dispose).toHaveBeenCalled();
  });

  it('超时按超时返回并中止子会话', async () => {
    vi.useFakeTimers();
    try {
      state.prompt.mockReturnValue(new Promise(() => {}));
      const tool = createSubagentTool(context);
      const pending = tool.execute('call-1', { task: '慢慢查' }, undefined, undefined, {} as never);
      await vi.advanceTimersByTimeAsync(600_001);
      const result = await pending;
      const payload = result.content?.[0];
      const handoff = JSON.parse((payload?.type === 'text' ? payload.text : '{}') ?? '{}') as {
        status: string;
        reason?: string;
      };
      expect(handoff.status).toBe('timeout');
      expect(state.abort).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('空任务直接报错，不开子会话', async () => {
    await expect(run('   ')).rejects.toThrow('要子智能体查什么');
    expect(state.openPiSession).not.toHaveBeenCalled();
  });
});
