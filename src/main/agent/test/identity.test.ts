// 身份回归：模型必须自称 TI Agent。
//
// 背景：Pi 的开场白第一句写死了「operating inside pi」，docs 节又把「用户问到 pi 本身」
// 列为去读 Pi 文档的触发条件 —— 用户问「你是什么」，模型正好命中，去读 Pi 的 README
// 然后自称 Pi。修法是 before_agent_start 里把整段提示词换掉身份句再交回去
// （Pi 不允许直接覆盖 preamble 节）。
//
// 这组用例断言的是**模型实际收到的请求体**，不是内部变量：提示词改的是发给模型的东西。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AgentSession } from '@earendil-works/pi-coding-agent';
import { MockOpenAiServer, mockFrames } from './mock-openai-server';

const root = mkdtempSync(join(tmpdir(), 'tiAgent-identity-'));
vi.mock('electron', () => ({ app: { getPath: () => root } }));
vi.mock('../../database', () => ({ getDatabase: () => null }));
vi.mock('../providers', () => ({ llmProviders: () => [], usableLlmProviders: () => [] }));
vi.mock('../environment', () => ({ agentEnvironment: () => ({}) }));
vi.mock('../../settings/task-notify', () => ({ notifyRunFinished: () => {} }));
vi.mock('../packages', () => ({ packagesEnabled: () => true, recordLoadDiagnostics: () => {} }));

import { openPiSession } from '../pi';
import { GLOBAL_RULES } from '../rules';
import { IDENTITY, withTiIdentity } from '../identity';

let server: MockOpenAiServer;
let session: AgentSession;

beforeAll(async () => {
  server = await MockOpenAiServer.start();
  const cwd = mkdtempSync(join(root, 'cwd-'));
  session = await openPiSession({
    cwd,
    selection: {
      provider: {
        id: 'p',
        name: 'mock',
        baseUrl: server.baseUrl,
        apiKey: 'test-only',
        models: ['mock-model'],
        presetId: null,
        enabled: true,
      },
      model: 'mock-model',
      effort: null,
    },
    appendSystemPrompt: ['产品说明：TI Agent 是本地 Agent 工作台。'],
    customTools: [],
    shellPath: process.env.SHELL ?? 'bash',
    skillPaths: [],
    globalSkillDirs: [],
    disabledSkills: new Set(),
    disabledTools: [],
  });
}, 60_000);

afterAll(async () => {
  await server?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** 最近一次请求里模型收到的系统提示词全文。 */
function sentSystemPrompt(): string {
  const request = server.requests.at(-1);
  const body = request?.body as { messages?: { role: string; content: unknown }[] } | undefined;
  const system = body?.messages?.find((message) => message.role === 'system');
  return typeof system?.content === 'string' ? system.content : '';
}

describe('提示词里的身份', () => {
  it('模型收到的是 TI Agent 的身份，不是 pi', async () => {
    server.enqueue({
      kind: 'sse',
      frames: [mockFrames.textDelta('ok'), mockFrames.finishFrame('stop')],
    });
    await session.prompt('你是什么？');
    const prompt = sentSystemPrompt();
    expect(prompt).toContain('You are TI Agent');
    expect(prompt).not.toContain('inside pi');
    // 1.10 的 docs 触发句是「the harness itself」：同样不能被换回成去读 Pi 文档的来源。
    expect(prompt).not.toContain('when the user asks about the harness itself');
  });

  it('换身份句没有动别的节：规则、命令清单与 skills 仍在提示词里', async () => {
    server.enqueue({
      kind: 'sse',
      frames: [mockFrames.textDelta('ok'), mockFrames.finishFrame('stop')],
    });
    await session.prompt('再来一次');
    const prompt = sentSystemPrompt();
    for (const rule of GLOBAL_RULES) expect(prompt).toContain(rule);
    expect(prompt).toContain('产品说明：TI Agent 是本地 Agent 工作台。');
    // 分节顺序不变：工具与规则仍在文档索引与命令清单之前，动态节仍在最后。
    expect(prompt.indexOf('<rules>')).toBeLessThan(prompt.indexOf('<addendum>'));
  });

  it('这一轮能带多少上下文真的进了内核：目录里没有的模型按 256K 走', () => {
    // mock-model 不在模型目录里：不知道它真能吃多少，就不假装支持大窗口。
    expect(session.model?.contextWindow).toBe(256_000);
  });
});

describe('身份替换', () => {
  it('换掉 Pi 的开场白，并换成自己的身份句（1.10 的措辞）', () => {
    const patched = withTiIdentity(
      'You are a coding assistant running inside pi, a coding agent harness. Help users inspect files, run commands, and modify code.\n\n<rules>\n- Be concise\n</rules>',
    );
    expect(patched.startsWith(IDENTITY)).toBe(true);
    expect(patched).not.toContain('running inside pi');
    expect(patched).toContain('<rules>');
  });

  it('旧版措辞（1.8 及之前）同样认得出', () => {
    const patched = withTiIdentity(
      'You are an expert coding assistant operating inside pi, a coding agent harness. You help users by reading files, executing commands, editing code, and writing new files.\n\n<rules>\n- Be concise\n</rules>',
    );
    expect(patched.startsWith(IDENTITY)).toBe(true);
    expect(patched).not.toContain('operating inside pi');
    expect(patched).toContain('<rules>');
  });

  it('Pi 改了措辞时，身份句仍然落在提示词第一句', () => {
    const patched = withTiIdentity('You are some coding assistant.\n\n<rules>\n- x\n</rules>');
    expect(patched.startsWith(IDENTITY)).toBe(true);
    expect(patched).toContain('<rules>');
  });

  it('重复替换是幂等的（每轮都会重算一次）', () => {
    const once = withTiIdentity('You are an expert coding assistant operating inside pi.');
    expect(withTiIdentity(once)).toBe(once);
  });

  it('文档索引不再把「用户问到 pi 本身」当成去读 Pi 文档的触发条件', () => {
    const patched = withTiIdentity(
      'Pi documentation (read only when the user asks about pi itself, its SDK, extensions, themes, skills, or TUI):\n- Main documentation: /x',
    );
    expect(patched).not.toContain('when the user asks about pi itself');
    expect(patched).toContain('Main documentation: /x');
  });

  it('1.10 的文档触发句同样换掉', () => {
    const patched = withTiIdentity(
      'Pi documentation (read only when the user asks about the harness itself, its SDK, extensions, themes, skills, or TUI):\n- Main documentation: /x',
    );
    expect(patched).not.toContain('when the user asks about the harness itself');
    expect(patched).toContain('Main documentation: /x');
  });
});
