// 上下文压缩与超限自愈：进度事件的顺序、空回复重试的次数、超限判定与重建上限。
import Database from 'better-sqlite3';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import {
  CompactionProgressReporter,
  EMPTY_REPLY_MAX_RETRIES,
  isContextOverflowError,
  isEmptyAssistantReply,
  isOversizedToolOutput,
  OVERFLOW_MAX_REBUILD_ATTEMPTS,
  overflowDiagnosticText,
  oversizedToolChars,
  type CompactionProgressEvent,
} from '../compaction-progress';

describe('压缩进度事件', () => {
  it('按 开始 → 进展 → 结束 的顺序上报，结束时提示消失', () => {
    const events: CompactionProgressEvent[] = [];
    const reporter = new CompactionProgressReporter((event) => events.push(event));
    reporter.start();
    reporter.spilled(3);
    reporter.rebuilding(1, OVERFLOW_MAX_REBUILD_ATTEMPTS);
    reporter.end();
    expect(events.map((event) => event.phase)).toEqual(['start', 'progress', 'progress', 'end']);
    expect(reporter.view).toBeUndefined();
    // 结束之后不再冒出提示：已经消失的一行不该又回来。
    reporter.rebuilding(2, OVERFLOW_MAX_REBUILD_ATTEMPTS);
    reporter.spilled(1);
    expect(events).toHaveLength(4);
    // 但下一次压缩照常能再出现。
    reporter.start();
    expect(events.at(-1)).toMatchObject({ phase: 'start', view: { kind: 'compacting' } });
  });

  it('转存的份数与重建的次数都带在事件里', () => {
    const events: CompactionProgressEvent[] = [];
    const reporter = new CompactionProgressReporter((event) => events.push(event));
    reporter.spilled(12);
    reporter.rebuilding(2, OVERFLOW_MAX_REBUILD_ATTEMPTS);
    expect(events[0]?.view).toEqual({ kind: 'spilled', count: 12 });
    expect(events[1]?.view).toEqual({
      kind: 'rebuilding',
      attempt: 2,
      max: OVERFLOW_MAX_REBUILD_ATTEMPTS,
    });
  });
});

describe('空回复判定', () => {
  it('没有正文也没有工具调用才算空', () => {
    expect(isEmptyAssistantReply({ content: [] })).toBe(true);
    expect(isEmptyAssistantReply({ content: [{ type: 'text', text: '   ' }] })).toBe(true);
    // 只有思考也算空：用户什么都没看到。
    expect(isEmptyAssistantReply({ content: [{ type: 'thinking', thinking: '想' }] })).toBe(true);
    expect(isEmptyAssistantReply({ content: [{ type: 'text', text: '有话说' }] })).toBe(false);
    expect(
      isEmptyAssistantReply({
        content: [{ type: 'toolCall', id: '1', name: 'read', arguments: {} }],
      }),
    ).toBe(false);
  });

  it('失败与中止不算空回复：它们各有各的处理路径', () => {
    expect(isEmptyAssistantReply({ content: [], stopReason: 'error' })).toBe(false);
    expect(isEmptyAssistantReply({ content: [], stopReason: 'aborted' })).toBe(false);
    // 没有回复 ≠ 空回复：扩展命令可能一条消息都不发。
    expect(isEmptyAssistantReply(undefined)).toBe(false);
  });
});

describe('超限判定', () => {
  it('认出各家措辞；用量贴顶时也按超限算', () => {
    expect(isContextOverflowError('400: context length exceeded', null)).toBe(true);
    expect(isContextOverflowError('prompt is too long', null)).toBe(true);
    expect(isContextOverflowError('maximum context length is 8192 tokens', null)).toBe(true);
    expect(isContextOverflowError('too many tokens', null)).toBe(true);
    expect(isContextOverflowError('请求失败', 99.5)).toBe(true);
    expect(isContextOverflowError('请求失败', 42)).toBe(false);
    expect(isContextOverflowError('rate limited', null)).toBe(false);
  });

  it('过大的工具输出按窗口折算，小窗口用字符数下限兜着', () => {
    expect(oversizedToolChars(256_000)).toBe(20_480);
    expect(isOversizedToolOutput(20_480, 256_000)).toBe(true);
    expect(isOversizedToolOutput(20_479, 256_000)).toBe(false);
    expect(oversizedToolChars(8_000)).toBe(8_000);
    expect(isOversizedToolOutput(8_000, 8_000)).toBe(true);
  });

  it('诊断说清超在哪、用量与上限各是多少、有哪些出路', () => {
    const text = overflowDiagnosticText({
      round: 3,
      rebuilds: 2,
      tokens: 262_000,
      limit: 262_144,
      biggest: { tool: 'bash', chars: 120_000 },
    });
    expect(text).toContain('第 3 轮');
    expect(text).toContain('262000');
    expect(text).toContain('262144');
    expect(text).toContain('bash');
    expect(text).toContain('压缩上下文');
    expect(text).toContain('裁掉过长的工具输出');
    expect(text).toContain('换一个上下文更长的模型');
  });
});

// ===== 会话层：空回复重试与超限自愈 =====

const state = vi.hoisted(() => ({
  db: null as Database.Database | null,
  root: '',
  messages: [] as AgentMessage[],
  prompts: [] as string[],
  nudges: [] as { customType: string; content: string }[],
  branch: [] as { id: string; parentId: string; type?: string; message: { role: string } }[],
  entries: [] as { id: string; type: string; message?: AgentMessage }[],
  contextEdits: [] as { targetId: string; text: string }[],
  compactCalls: [] as (string | undefined)[],
  /** 每一次模型回复的脚本：按序取用，用完沿用最后一个。 */
  replies: [] as (() => AssistantMessage)[],
  replyIndex: 0,
  onEvent: null as ((event: unknown) => void) | null,
}));

vi.mock('electron', () => ({ app: { getPath: () => state.root }, shell: {} }));
vi.mock('../../database', () => ({ getDatabase: () => state.db }));
// 一个可用的提供商：会话钉死它（自动模式不参与路由）。
const providers = vi.hoisted(() => [
  {
    id: 'p1',
    name: 'test',
    baseUrl: 'https://example.invalid/v1',
    apiKey: 'k',
    models: ['m'],
    presetId: null,
    enabled: true,
  },
]);
vi.mock('../providers', () => ({
  llmProviders: () => providers,
  usableLlmProviders: () => providers,
  routeCandidates: () => providers,
  markProviderUnhealthy: () => {},
  isTransientProviderFailure: () => false,
  pickReachableProvider: async () => undefined,
}));
vi.mock('../../documents/runtime', () => ({
  DOCUMENT_SKILL: 'document-reading',
  assertDocumentDependency: () => {},
}));
vi.mock('../environment', () => ({
  agentEnvironment: () => ({
    sessionOptions: async () => ({}),
    workspaceRoot: () => {
      const root = join(state.root, 'TI Agent', 'workspace');
      mkdirSync(root, { recursive: true });
      return root;
    },
  }),
}));
vi.mock('../../settings/task-notify', () => ({ notifyRunFinished: () => {} }));
vi.mock('../extensions', () => ({
  bindSessionExtensions: async () => {},
  extensionCommand: () => false,
  releaseExtensionUi: () => {},
  sessionSlashCommands: () => [],
  shutdownSession: async (session: { dispose(): void }) => session.dispose(),
}));
vi.mock('../packages', () => ({ packagesEnabled: () => false }));
vi.mock('../verifier', () => ({
  VERIFY_MAX_ROUNDS: 2,
  runVerifier: async () => null,
  needsVerification: () => false,
}));
vi.mock('../repo-index', () => ({ refreshRepoIndex: async () => {} }));
vi.mock('../checkpoint', () => ({
  createCheckpoint: async () => null,
  isGitRepo: async () => false,
  listCheckpoints: async () => [],
  previewRestore: async () => ({ files: [], kept: [] }),
  restoreCheckpoint: async () => ({ restored: [] }),
}));
// 工具输出索引会真开 SQLite：这里换成桩，只看有没有调用。
const indexOutput = vi.hoisted(() => vi.fn(() => true));
vi.mock('../output-index', () => ({ indexOutput }));

/** 一条助手回复（脚本化）。 */
function assistantReply(reply: Partial<AssistantMessage>): AssistantMessage {
  return {
    role: 'assistant',
    content: [],
    api: 'openai-completions',
    provider: 'test',
    model: 'm',
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp: Date.now(),
    ...reply,
  } as AssistantMessage;
}

vi.mock('../pi', () => ({
  piSessionsDir: () => join(state.root, 'pi', 'sessions'),
  resolveModel: async ({ model }: { model: string }) => ({ model, thinking: 'off' }),
  openPiSession: async () => ({
    setModel: async () => {},
    setThinkingLevel: () => {},
    subscribe: (handler: (event: unknown) => void) => {
      state.onEvent = handler;
      return () => {};
    },
    get messages() {
      return state.messages;
    },
    get model() {
      return { contextWindow: 256_000 };
    },
    get isCompacting() {
      return false;
    },
    getSessionStats: () => ({
      contextUsage: { tokens: 262_000, contextWindow: 256_000, percent: 100 },
      tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    }),
    dispose: () => {},
    compact: async (instructions?: string) => {
      state.compactCalls.push(instructions);
      return { estimatedTokensAfter: 1000 };
    },
    abort: async () => {},
    refreshContext: () => {},
    sessionManager: {
      // 统计缓存的失效键：这里的 stats 是常量，恒定键即可（永远命中同一份）。
      getEntryCount: () => 0,
      getLeafId: () => null,
      // 当前分支的条目：用户消息在前，工具结果在后（内核就是这样一条链）。
      getBranch: () => [...state.branch, ...state.entries],
      branch: (_parentId: string) => {
        const last = state.messages.findLastIndex((message) => message.role === 'user');
        state.messages = state.messages.slice(0, last);
        state.branch = state.branch.slice(0, Math.max(0, state.branch.length - 1));
      },
      resetLeaf: () => {
        state.messages = [];
        state.branch = [];
      },
      buildSessionContext: () => ({ messages: state.messages }),
      getEntries: () => state.entries,
      appendContextEdit: (targetId: string, replacement: { content: { text?: string }[] }) => {
        state.contextEdits.push({ targetId, text: replacement.content[0]?.text ?? '' });
        return 'edit-1';
      },
    },
    agent: { state: { messages: [] as AgentMessage[] } },
    prompt: async (text: string) => {
      state.prompts.push(text);
      state.messages.push({ role: 'user', content: text, timestamp: Date.now() });
      state.branch.push({
        id: `u${state.branch.length}`,
        parentId: 'root',
        type: 'message',
        message: { role: 'user' },
      });
      const make = state.replies[Math.min(state.replyIndex, state.replies.length - 1)];
      if (make) state.messages.push(make());
      state.replyIndex += 1;
    },
    sendCustomMessage: async (
      message: { customType: string; content: string },
      options?: { triggerTurn?: boolean },
    ) => {
      state.nudges.push(message);
      state.messages.push({
        role: 'custom',
        customType: message.customType,
        content: message.content,
        display: false,
        timestamp: Date.now(),
      } as unknown as AgentMessage);
      if (options?.triggerTurn) {
        const make = state.replies[Math.min(state.replyIndex, state.replies.length - 1)];
        if (make) state.messages.push(make());
        state.replyIndex += 1;
      }
    },
  }),
}));

import { askSession, invalidateSessions, newSession } from '../session';

beforeEach(() => {
  state.messages = [];
  state.prompts = [];
  state.nudges = [];
  state.branch = [];
  state.entries = [];
  state.contextEdits = [];
  state.compactCalls = [];
  state.replies = [];
  state.replyIndex = 0;
  state.onEvent = null;
  indexOutput.mockClear();
  state.root = mkdtempSync(join(tmpdir(), 'tiAgent-compaction-'));
  state.db = new Database(':memory:');
  state.db.exec(`
    CREATE TABLE workspace_entries (id TEXT PRIMARY KEY, parent_id TEXT, name TEXT NOT NULL,
      kind TEXT NOT NULL, local_path TEXT, remote_id TEXT, updated_at TEXT NOT NULL);
    CREATE TABLE sessions (id TEXT PRIMARY KEY,
      project_id TEXT REFERENCES workspace_entries(id) ON DELETE SET NULL, file TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '新对话', message_count INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0,
      cwd TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      provider_id TEXT, model TEXT, effort TEXT);
    CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
});

afterEach(() => {
  vi.restoreAllMocks();
  invalidateSessions();
  state.db?.close();
  rmSync(state.root, { recursive: true, force: true });
});

/** 造一个会话：模型可用（自动模式不参与路由）。 */
async function chat() {
  const created = newSession(null, 'chat');
  state
    .db!.prepare('UPDATE sessions SET provider_id=?, model=? WHERE id=?')
    .run('p1', 'm', created.sessionId);
  return created;
}

it('模型连续返回空回复：按上限重试，如实告诉用户，不静默卡住', async () => {
  state.replies = [() => assistantReply({ content: [] })];
  const session = await chat();
  const response = await askSession(session.sessionId!, {
    text: '在吗',
    attachments: [],
    context: [],
    comments: [],
  });
  // 首次 + 上限次重试。
  expect(state.prompts).toHaveLength(1);
  expect(state.nudges).toHaveLength(EMPTY_REPLY_MAX_RETRIES);
  expect(state.nudges[0]?.content).toContain('空的');
  expect(response.messages.at(-1)?.content).toContain('空回复');
});

it('请求超出上下文上限：压缩救回来了就继续跑，不把错误抛给用户', async () => {
  state.replies = [
    () =>
      assistantReply({
        content: [],
        stopReason: 'error',
        errorMessage: '400: context length exceeded',
      }),
    () => assistantReply({ content: [{ type: 'text', text: '接着做完了' }] }),
  ];
  const session = await chat();
  const response = await askSession(session.sessionId!, {
    text: '继续',
    attachments: [],
    context: [],
    comments: [],
  });
  expect(state.compactCalls).toHaveLength(1);
  expect(response.messages.at(-1)?.content).toContain('接着做完了');
});

it('压缩也救不回来：重建到上限，如实说清超在哪、有哪些出路', async () => {
  state.replies = [
    () =>
      assistantReply({
        content: [],
        stopReason: 'error',
        errorMessage: '400: context length exceeded',
      }),
  ];
  state.entries = [
    {
      id: 'e1',
      type: 'message',
      message: {
        role: 'toolResult',
        toolName: 'bash',
        toolCallId: 'c1',
        content: [{ type: 'text', text: 'x'.repeat(50_000) }],
      } as unknown as AgentMessage,
    },
  ];
  const session = await chat();
  const response = await askSession(session.sessionId!, {
    text: '继续',
    attachments: [],
    context: [],
    comments: [],
  });
  // 压缩一次 + 重建到上限；不再无限重试。
  expect(state.compactCalls).toHaveLength(1);
  expect(indexOutput).toHaveBeenCalled();
  expect(state.contextEdits[0]?.text).toContain('search_output');
  const last = response.messages.at(-1)?.content ?? '';
  expect(last).toContain('上下文超出上限');
  expect(last).toContain(`已重建 ${OVERFLOW_MAX_REBUILD_ATTEMPTS} 次`);
  expect(last).toContain('压缩上下文');
  expect(last).toContain('裁掉过长的工具输出');
});
