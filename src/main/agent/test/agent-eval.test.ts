// 轨迹级评估：断言模型**实际看到**的提示词与**实际走出的**工具调用序列。
//
// 与单元测试的区别：单元测试问「某个函数算得对不对」，评估问「把模型放进真实会话里
// 跑一遍，它看到什么、它做了什么」。模型是脚本化的，会话与工具是真的 —— 所以
// 「计划有没有进提示词」「记忆能不能跨会话读回来」这类问题不会靠人读代码来保证。
//
// 跑法：pnpm test src/main/agent/test/agent-eval.test.ts（或 pnpm eval）
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AgentSession } from '@earendil-works/pi-coding-agent';

const root = mkdtempSync(join(tmpdir(), 'tiAgent-eval-'));

vi.mock('electron', () => ({ app: { getPath: () => root } }));

import { openPiSession } from '../pi';
import { GLOBAL_RULES } from '../rules';
import { createMemoryTool, createPlanTool, planSection } from '../notes';
import { MockOpenAiServer, mockFrames, type RecordedRequest } from './mock-openai-server';

const SESSION = 'eval-session';
const PROJECT = 'eval-project';

let server: MockOpenAiServer;

/** 开一个带计划与记忆工具的会话；模型是脚本化的，但会话与工具是真的。 */
async function openSession(tools: string[] = ['plan_update', 'memory']) {
  const customTools = [
    ...(tools.includes('plan_update') ? [createPlanTool(root, SESSION)!] : []),
    ...(tools.includes('memory') ? [createMemoryTool(root, PROJECT)!] : []),
  ];
  const session = await openPiSession({
    cwd: root,
    selection: {
      provider: {
        id: 'eval',
        name: 'eval',
        baseUrl: server.baseUrl,
        apiKey: 'test-only',
        models: ['eval-model'],
        presetId: null,
        enabled: true,
      },
      model: 'eval-model',
      effort: null,
    },
    appendSystemPrompt: ['产品说明：TI Agent 是本地 Agent 工作台。'],
    customTools,
    shellPath: process.env.SHELL ?? 'bash',
    skillPaths: [],
    globalSkillDirs: [],
    disabledSkills: new Set(),
    disabledTools: [],
    // 当前计划每轮现取 —— 与真实会话走同一条路。
    sessionState: () => planSection(root, SESSION),
  });
  return session;
}

/** 这轮请求里模型看到的系统提示词全文。 */
function systemOf(request: RecordedRequest | undefined): string {
  const body = request?.body as { messages?: { role: string; content: unknown }[] } | undefined;
  const system = body?.messages?.find((message) => message.role === 'system');
  return typeof system?.content === 'string' ? system.content : '';
}

/** 会话里模型发出的工具调用名（按顺序）。 */
function toolCalls(session: AgentSession): string[] {
  const names: string[] = [];
  for (const message of session.messages) {
    if (message.role !== 'assistant') continue;
    for (const block of message.content) {
      if (block.type === 'toolCall') names.push(block.name);
    }
  }
  return names;
}

/** 工具结果正文。 */
function toolResults(session: AgentSession): string {
  const parts: string[] = [];
  for (const message of session.messages) {
    if (message.role !== 'toolResult') continue;
    for (const block of message.content) {
      if (block.type === 'text') parts.push(block.text);
    }
  }
  return parts.join('\n');
}

beforeAll(async () => {
  server = await MockOpenAiServer.start();
});

afterAll(async () => {
  await server?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('评估场景', () => {
  it('计划写进去之后，每一轮的提示词里都带着它', async () => {
    const session = await openSession(['plan_update']);
    server.enqueue({
      kind: 'sse',
      frames: [
        mockFrames.toolCallDelta({
          index: 0,
          id: 'call-plan',
          name: 'plan_update',
          arguments: JSON.stringify({
            goal: '把登录流程改好',
            constraints: ['不要改数据库结构'],
            steps: [{ text: '读现有实现', status: 'doing' }],
          }),
        }),
        mockFrames.finishFrame('tool_calls'),
      ],
    });
    server.enqueue({
      kind: 'sse',
      frames: [mockFrames.textDelta('好，先读实现。'), mockFrames.finishFrame('stop')],
    });
    await session.prompt('登录有问题，帮我改好');
    expect(toolCalls(session)).toEqual(['plan_update']);
    // 计划真的写进文件了（不是只在提示词里晃一眼）。
    expect(toolResults(session)).toContain('计划已更新');
    expect(existsSync(join(root, 'notes', 'plan', `${SESSION}.md`))).toBe(true);

    // 下一轮用户发言：提示词里带着目标与约束（长任务不丢目标就靠这个）。
    server.enqueue({
      kind: 'sse',
      frames: [mockFrames.textDelta('继续。'), mockFrames.finishFrame('stop')],
    });
    await session.prompt('继续');
    const second = systemOf(server.requests.at(-1));
    expect(second).toContain('当前计划');
    expect(second).toContain('把登录流程改好');
    expect(second).toContain('不要改数据库结构');
    await session.dispose();
  });

  it('项目记忆跨会话还在：下一个会话读得到上轮记下的结论', async () => {
    const first = await openSession(['memory']);
    server.enqueue({
      kind: 'sse',
      frames: [
        mockFrames.toolCallDelta({
          index: 0,
          id: 'call-mem',
          name: 'memory',
          arguments: JSON.stringify({ command: 'append', text: '登录入口在 src/auth/login.ts' }),
        }),
        mockFrames.finishFrame('tool_calls'),
      ],
    });
    server.enqueue({
      kind: 'sse',
      frames: [mockFrames.textDelta('记下了。'), mockFrames.finishFrame('stop')],
    });
    await first.prompt('查一下登录入口在哪');
    expect(toolCalls(first)).toEqual(['memory']);
    await first.dispose();

    // 新会话：同一个项目，记忆还在。
    const second = await openSession(['memory']);
    server.enqueue({
      kind: 'sse',
      frames: [
        mockFrames.toolCallDelta({
          index: 0,
          id: 'call-mem2',
          name: 'memory',
          arguments: JSON.stringify({ command: 'view' }),
        }),
        mockFrames.finishFrame('tool_calls'),
      ],
    });
    server.enqueue({
      kind: 'sse',
      frames: [mockFrames.textDelta('在 src/auth/login.ts。'), mockFrames.finishFrame('stop')],
    });
    await second.prompt('再确认一下登录入口');
    expect(toolResults(second)).toContain('登录入口在 src/auth/login.ts');
    await second.dispose();
  });

  it('提示词契约：身份、全局规则与工具说明都在模型眼前', async () => {
    const session = await openSession();
    server.enqueue({
      kind: 'sse',
      frames: [mockFrames.textDelta('好。'), mockFrames.finishFrame('stop')],
    });
    await session.prompt('你好');
    const prompt = systemOf(server.requests.at(-1));
    expect(prompt).toContain('You are TI Agent');
    for (const rule of GLOBAL_RULES) expect(prompt).toContain(rule);
    // 工具说明里有它们各自的使用时机（模型据此决定什么时候用）。
    expect(prompt).toContain('plan_update');
    expect(prompt).toContain('memory');
    await session.dispose();
  });
});
