// 行为规则与命令清单真的进了会话的提示词：起一个真 Pi 会话（mock 模型服务），
// 读它最终发出的 system 消息，验证规则落在 rules 节、命令清单在 addendum 节。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AgentSession } from '@earendil-works/pi-coding-agent';
import { MockOpenAiServer, mockFrames } from './mock-openai-server';

const root = mkdtempSync(join(tmpdir(), 'tiAgent-rules-'));
vi.mock('electron', () => ({ app: { getPath: () => root } }));
vi.mock('../../database', () => ({ getDatabase: () => null }));

import { openPiSession } from '../pi';
import { commandSummary } from '../commands';
import { GLOBAL_RULES } from '../rules';

vi.mock('../providers', () => ({ llmProviders: () => [], usableLlmProviders: () => [] }));
vi.mock('../environment', () => ({ agentEnvironment: () => ({}) }));
vi.mock('../../settings/task-notify', () => ({ notifyRunFinished: () => {} }));
vi.mock('../packages', () => ({ packagesEnabled: () => true, recordLoadDiagnostics: () => {} }));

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
    appendSystemPrompt: ['可用命令（参数见 ti help）：\nquery_todos（查待办）'],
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

/** 从会话消息里找那条 system 消息的各节内容。 */
function sections(): Record<string, string> {
  const message = session.messages.find((item) => item.role === 'system') as
    { sections?: Record<string, string> } | undefined;
  return message?.sections ?? {};
}

describe('行为规则真的进了会话提示词', () => {
  it('rules 节里带着全部全局规则', async () => {
    server.enqueue({
      kind: 'sse',
      frames: [mockFrames.textDelta('ok'), mockFrames.finishFrame('stop')],
    });
    await session.prompt('hello');
    const rules = sections().rules ?? '';
    expect(rules).toBeTruthy();
    for (const rule of GLOBAL_RULES) expect(rules).toContain(rule);
  });

  it('规则落在 rules 节，不在 addendum 节（addendum 是产品说明位）', async () => {
    server.enqueue({
      kind: 'sse',
      frames: [mockFrames.textDelta('ok'), mockFrames.finishFrame('stop')],
    });
    await session.prompt('hello again');
    const all = sections();
    expect(all.addendum ?? '').not.toContain(GLOBAL_RULES[0]!);
  });

  it('命令清单在 addendum 节（随 appendSystemPrompt 进来）', async () => {
    server.enqueue({
      kind: 'sse',
      frames: [mockFrames.textDelta('ok'), mockFrames.finishFrame('stop')],
    });
    await session.prompt('hello third');
    expect(sections().addendum ?? '').toContain('query_todos');
  });
});

describe('命令清单', () => {
  it('列出每个域与域内的命令名', () => {
    const summary = commandSummary();
    expect(summary).toContain('todo');
    expect(summary).toContain('query_todos');
    expect(summary).toContain('timetable');
    expect(summary).toContain('workspace');
  });

  it('每个命令都带一句说明（模型不用再问 help 才知道这个命令干什么）', () => {
    // 每个域一行，域内的命令逐个带括号说明。
    const lines = commandSummary()
      .split('\n')
      .filter((line) => line.startsWith('  '));
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const line of lines) expect(line).toMatch(/^\s+\w+（.+）/);
  });
});
