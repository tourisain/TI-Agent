// 会话层：Pi 消息 → WorkspaceChat 投影；会话 cwd 取库里的 cwd 列（随聊是私有目录，资料页是课程目录），
// cwd 为 NULL 时按项目目录/工作区根解析，项目目录缺失时报错而不换目录。
import Database from 'better-sqlite3';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentMessage } from '@earendil-works/pi-agent-core';

const state = vi.hoisted(() => ({
  db: null as Database.Database | null,
  root: '',
  configured: false,
  messages: [] as AgentMessage[],
  prompts: [] as string[],
  /** 关键动作的顺序：重发之前必须先 abort 旧流（否则旧流晚到的事件盖掉新流）。 */
  order: [] as string[],
  onPrompt: null as (() => void | Promise<void>) | null,
  /** 假会话的事件回调：用例用它发工具事件（本轮调过哪些工具，验证回路靠这个判断）。 */
  onEvent: null as ((event: unknown) => void) | null,
  /** 假会话：每建一次实例加一；compact 的行为与是否在压缩由用例设置。 */
  opened: 0,
  disposed: 0,
  compacting: false,
  compact: null as ((instructions?: string) => Promise<unknown>) | null,
  compactCalls: [] as (string | undefined)[],
  providers: [] as {
    id: string;
    name: string;
    baseUrl: string;
    apiKey: string;
    models: string[];
    presetId: null;
    enabled: boolean;
  }[],
  /** 假会话上的 setModel 调用（模型 id）。 */
  modelSwitches: [] as string[],
  /** 假会话的统计：默认没有上下文用量，用例自己填。 */
  stats: { contextUsage: null } as unknown as {
    contextUsage: { tokens: number | null; contextWindow: number; percent: number | null } | null;
    tokens: { input: number; output: number; cacheRead: number; cacheWrite: number; total: number };
  },
  /** 假熔断表：记下被标为不健康的端点。 */
  unhealthy: new Set<string>(),
  /** 假请求失败：这一轮 prompt 回一条 stopReason=error 的回复（降级路径靠它触发）。 */
  failWith: null as string | null,
  /** 假会话分支：降级时内核退回到用户消息之前，这里只记退到了哪。 */
  branch: [] as { id: string; parentId: string; message: { role: string } }[],
  branchedTo: null as string | null,
  // 会话统计缓存的失效键：假会话没有真条目，每次自增让缓存永不命中，
  // 测试里读到的永远是当次写进去的 stats。
  statsKey: 0,
}));
vi.mock('electron', () => ({ app: { getPath: () => state.root }, shell: {} }));
vi.mock('../../database', () => ({ getDatabase: () => state.db }));
vi.mock('../providers', () => ({
  llmProviders: () => (state.configured ? state.providers : []),
  usableLlmProviders: () =>
    state.configured ? state.providers.filter(({ enabled }) => enabled) : [],
  // 路由排序与熔断的真逻辑在 providers.test.ts 里验；这里只给会话层要用的最小行为。
  routeCandidates: () => (state.configured ? state.providers.filter(({ enabled }) => enabled) : []),
  markProviderUnhealthy: (id: string) => {
    state.unhealthy.add(id);
  },
  isTransientProviderFailure: (text: string) =>
    /fetch failed|ECONNREFUSED|timed out|timeout|too many requests|\b429\b/i.test(text),
  // 判断点换端点的逻辑在 providers.test.ts 里验；这里没有判断模型，一律不换。
  pickReachableProvider: async () => undefined,
}));
vi.mock('../../documents/runtime', () => ({
  DOCUMENT_SKILL: 'document-reading',
  assertDocumentDependency: () => {},
}));
vi.mock('../pi', () => ({
  piSessionsDir: () => join(state.root, 'pi', 'sessions'),
  resolveModel: async ({ model }: { model: string }) => ({ model, thinking: 'off' }),
  openPiSession: async () => ({
    setModel: async (model: string) => {
      state.modelSwitches.push(model);
    },
    setThinkingLevel: () => {},
    opened: ++state.opened,
    subscribe: (handler: (event: unknown) => void) => {
      state.onEvent = handler;
      return () => {};
    },
    get messages() {
      return state.messages;
    },
    get isCompacting() {
      return state.compacting;
    },
    getSessionStats: () => state.stats,
    dispose: () => {
      state.disposed++;
    },
    compact: async (instructions?: string) => {
      state.compactCalls.push(instructions);
      return state.compact?.(instructions);
    },
    abort: async () => {
      state.order.push('abort');
    },
    // 降级时内核会退回到用户消息之前再重发；这里照着做：把这一轮从上下文里摘掉。
    sessionManager: {
      getEntryCount: () => (state.statsKey += 1),
      getLeafId: () => null,
      getBranch: () => state.branch,
      branch: (parentId: string) => {
        state.branchedTo = parentId;
        const last = state.messages.findLastIndex((message) => message.role === 'user');
        state.messages = state.messages.slice(0, last);
      },
      resetLeaf: () => {
        state.messages = [];
      },
      buildSessionContext: () => ({ messages: state.messages }),
    },
    agent: { state: { messages: [] as AgentMessage[] } },
    prompt: async (text: string) => {
      state.prompts.push(text);
      state.order.push('prompt');
      state.messages.push({ role: 'user', content: text, timestamp: Date.now() });
      state.branch.push({
        id: `u${state.branch.length}`,
        parentId: 'root',
        message: { role: 'user' },
      });
      if (state.failWith) {
        // 端点不通：内核回一条出错的助手回复，重发后就不该再错。
        const error = state.failWith;
        state.failWith = null;
        state.messages.push({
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
          stopReason: 'error',
          errorMessage: error,
          timestamp: Date.now(),
        });
      }
      await state.onPrompt?.();
    },
  }),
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
// 检查点会真去跑 git（还在跑的 git 进程会让测试清理目录失败）：这里换成桩，
// 检查点本身的行为由 checkpoint.test.ts 单独验。
const checkpoint = vi.hoisted(() => ({
  create: vi.fn(async (_cwd: string, _sessionId: string, _message: string) => null),
}));
vi.mock('../checkpoint', () => ({
  createCheckpoint: checkpoint.create,
  isGitRepo: async () => false,
  listCheckpoints: async () => [],
  previewRestore: async () => ({ files: [], kept: [] }),
  restoreCheckpoint: async () => ({ restored: [] }),
}));
vi.mock('../extensions', () => ({
  bindSessionExtensions: async () => {},
  extensionCommand: (_session: unknown, text: string) => text.startsWith('/ext-'),
  releaseExtensionUi: () => {},
  sessionSlashCommands: () => [],
  shutdownSession: async (session: { dispose(): void }) => session.dispose(),
}));
vi.mock('../packages', () => ({ packagesEnabled: () => false }));
// 试验功能的两个外部动作换成桩：验证回路与压缩前的索引刷新。
const verifier = vi.hoisted(() => ({ run: vi.fn(async () => null) }));
vi.mock('../verifier', () => ({
  VERIFY_MAX_ROUNDS: 2,
  runVerifier: verifier.run,
  // 真判定换成桩：这里只关心"要不要验"，工具名由用例给。
  needsVerification: (names: Iterable<string>) => {
    for (const name of names) if (name !== 'read') return true;
    return false;
  },
}));
const repoIndex = vi.hoisted(() => ({ refresh: vi.fn(async () => {}) }));
vi.mock('../repo-index', () => ({ refreshRepoIndex: repoIndex.refresh }));
import {
  askSession,
  invalidateSessions,
  newSession,
  openSession,
  projectMessages,
  listSessionTurnChanges,
  readSessionTurnFileChange,
  readSessionUncommittedChanges,
  cancelRun,
  contextUsageView,
  deleteSession,
  recoverInterruptedSessions,
  runSessionCommand,
  setSessionModel,
  compactForkedFile,
  healedSessionFile,
  subscribeChat,
  toolActivity,
} from '../session';
import { readChatAttachment, stageChatMedia } from '../media';
import { closeOutputIndex } from '../output-index';

describe('数据目录搬家后，旧会话不该看起来像丢了', () => {
  const id = 'aaaaaaaa-0000-4000-8000-000000000001';
  const name = `2026-01-01T00-00-00-000Z_${id}.jsonl`;

  function seedSessionRow(file: string) {
    state
      .db!.prepare(
        'INSERT INTO sessions (id, project_id, file, title, message_count, archived, pinned, cwd, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      )
      .run(id, null, file, '旧的', 3, 0, 0, 'D:/p', 'x', 'x');
  }

  it('按 id 在当前会话目录里找回文件，并把库里的路径改成新的', () => {
    const directory = join(state.root, 'pi', 'sessions');
    mkdirSync(directory, { recursive: true });
    const file = join(directory, name);
    writeFileSync(file, '{"type":"session"}\n', 'utf8');
    const stale = join('E:', 'old', 'pi', 'sessions', name);
    seedSessionRow(stale);
    expect(healedSessionFile(id, stale)).toBe(file);
    expect(
      (state.db!.prepare('SELECT file FROM sessions WHERE id=?').get(id) as { file: string }).file,
    ).toBe(file);
  });

  it('文件真的没了就返回 undefined，不假装找到', () => {
    seedSessionRow(join('E:', 'old', 'gone.jsonl'));
    expect(healedSessionFile(id, join('E:', 'old', 'gone.jsonl'))).toBeUndefined();
  });
});

describe('分叉不整段复制工具输出', () => {
  // 转存会打开本机的输出索引库；它在 Windows 上会占住临时目录，afterEach 删不掉。
  afterEach(() => closeOutputIndex());

  it('超长工具结果换成一行指针，消息 id 与时间戳一个字都不动', async () => {
    const file = join(state.root, 'fork.jsonl');
    const big = 'x'.repeat(5000);
    const lines = [
      JSON.stringify({ type: 'session', version: 3, id: 'f', cwd: 'D:/p' }),
      JSON.stringify({
        type: 'message',
        id: 'm1',
        parentId: null,
        timestamp: '2026-01-01T00:00:00.000Z',
        message: { role: 'user', content: [{ type: 'text', text: '跑一下测试' }] },
      }),
      JSON.stringify({
        type: 'message',
        id: 'm2',
        parentId: 'm1',
        timestamp: '2026-01-01T00:00:01.000Z',
        message: {
          role: 'toolResult',
          toolName: 'bash',
          content: [{ type: 'text', text: big }],
        },
      }),
      JSON.stringify({
        type: 'message',
        id: 'm3',
        parentId: 'm2',
        timestamp: '2026-01-01T00:00:02.000Z',
        message: { role: 'assistant', content: [{ type: 'text', text: '全过了' }] },
      }),
    ];
    writeFileSync(file, lines.join('\n') + '\n', 'utf8');
    expect(await compactForkedFile(file, 'D:/p')).toBe(1);
    const after = readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(after).toHaveLength(4);
    // 结构与时间戳原样：分叉里的 parentId 链不能断。
    expect(after.map((entry) => entry.id)).toEqual(['f', 'm1', 'm2', 'm3']);
    expect(after[2]!.parentId).toBe('m1');
    expect(after[2]!.timestamp).toBe('2026-01-01T00:00:01.000Z');
    // 正文换成指针，原文不再在这儿。
    const content = (after[2]!.message as { content: { text: string }[] }).content;
    expect(content[0]!.text).toContain('工具输出转存');
    expect(content[0]!.text).toContain('5000');
    // 用户与助手正文不动。
    expect(JSON.stringify(after[1])).toContain('跑一下测试');
    expect(JSON.stringify(after[3])).toContain('全过了');
  });
});

describe('toolActivity：正在执行那一行显示什么', () => {
  it('带文件的工具给出文件名，带正文的再给字符数', () => {
    expect(toolActivity('write', { path: 'D:\\p\\src\\main.ts', content: 'x'.repeat(1500) })).toBe(
      'write main.ts · 1.5k 字符',
    );
    expect(toolActivity('edit', { path: '/p/a.ts', newText: '改了两个字' })).toBe(
      'edit a.ts · 5 字符',
    );
    expect(toolActivity('read', { path: 'C:\\p\\b.md' })).toBe('read b.md');
  });

  it('不把命令与正文抄进这一行（它会进托盘和系统通知）', () => {
    const secret = 'curl -H "Authorization: Bearer sk-live-123" https://x';
    expect(toolActivity('bash', { command: secret })).toBe('bash');
    expect(toolActivity('browser_use', { action: 'click', selector: '#a' })).toBe('browser_use');
  });
});
import * as changes from '../changes';
import { getWorkspaceState, removeWorkspaceEntry } from '../../workspace/api';

beforeEach(() => {
  state.configured = false;
  state.messages = [];
  state.prompts = [];
  state.order = [];
  state.onPrompt = null;
  state.onEvent = null;
  state.opened = 0;
  state.disposed = 0;
  state.compacting = false;
  state.compact = null;
  state.compactCalls = [];
  state.providers = [
    {
      id: 'p1',
      name: 'test',
      baseUrl: 'https://example.invalid/v1',
      apiKey: 'k',
      models: ['m', 'm2'],
      presetId: null,
      enabled: true,
    },
  ];
  state.modelSwitches = [];
  state.unhealthy = new Set();
  state.failWith = null;
  state.branch = [];
  state.branchedTo = null;
  state.stats = { contextUsage: null } as never;
  verifier.run.mockClear();
  verifier.run.mockResolvedValue(null);
  repoIndex.refresh.mockClear();
  state.root = mkdtempSync(join(tmpdir(), 'tiAgent-session-'));
  state.db = new Database(':memory:');
  state.db.pragma('foreign_keys = ON');
  state.db.exec(`
    CREATE TABLE workspace_entries (id TEXT PRIMARY KEY, parent_id TEXT, name TEXT NOT NULL,
      kind TEXT NOT NULL, local_path TEXT, remote_id TEXT,
      updated_at TEXT NOT NULL);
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

it.each([false, true])('移除项目会删除名下全部会话与条目行 (remote=%s)', async (remote) => {
  const id = crypto.randomUUID();
  const directory = remote ? '/remote/course' : join(state.root, 'project');
  if (!remote) mkdirSync(directory);
  const remoteId = remote ? crypto.randomUUID() : null;
  state
    .db!.prepare(
      'INSERT INTO workspace_entries (id, name, kind, local_path, remote_id, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(id, 'project', 'project', directory, remoteId, 'now');
  const chat = newSession(id, 'chat');
  state
    .db!.prepare(
      'INSERT INTO sessions (id, project_id, file, archived, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)',
    )
    .run(crypto.randomUUID(), id, '', 'now', 'now');
  await removeWorkspaceEntry(id);
  expect(state.db!.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 });
  expect(state.db!.prepare('SELECT count(*) AS n FROM workspace_entries').get()).toEqual({
    n: 0,
  });
  expect(() => openSession(chat.sessionId!)).toThrow();
});

it('真实 ask 生命周期冻结文件变化并将 turnId 持久化到消息元数据', async () => {
  state.configured = true;
  const chat = newSession(null, 'chat');
  const path = join(chat.cwd!, 'output.txt');
  writeFileSync(path, 'before');
  state.onPrompt = () => {
    writeFileSync(path, 'after');
  };
  const response = await askSession(chat.sessionId!, {
    text: '生成文件',
    attachments: [],
    context: [],
    comments: [],
  });
  const turns = await listSessionTurnChanges(chat.sessionId!);
  expect(turns).toHaveLength(1);
  expect(turns[0]).toMatchObject({
    state: 'complete',
    runStatus: 'completed',
    files: [{ path: 'output.txt', status: 'modified' }],
  });
  expect(response.messages[0]?.turnId).toBe(turns[0]!.turnId);
  expect(
    await readSessionTurnFileChange(chat.sessionId!, turns[0]!.turnId, 'output.txt'),
  ).toMatchObject({ before: 'before', after: 'after' });
  expect(await readSessionUncommittedChanges(chat.sessionId!)).toMatchObject({
    available: false,
    reason: 'not-git',
  });
  // 本轮生成的文件登记进资料页：随聊的私有目录不在资料树里，靠这条登记才出现在「资料」。
  // 登记分两层：先有「随聊产出」这个落点（目录条目），文件挂在它下面。
  expect(state.db!.prepare('SELECT name, kind, local_path FROM workspace_entries').all()).toEqual([
    { name: '随聊产出', kind: 'folder', local_path: chat.cwd! },
    { name: 'output.txt', kind: 'file', local_path: path },
  ]);
});

it('本轮生成的文件在资料树里看得见（随聊私有目录，不在树根下）', async () => {
  state.configured = true;
  const chat = newSession(null, 'chat');
  const file = join(chat.cwd!, 'report.md');
  const nested = join(chat.cwd!, 'sub', 'data.txt');
  state.onPrompt = () => {
    writeFileSync(file, '内容');
    mkdirSync(join(chat.cwd!, 'sub'), { recursive: true });
    writeFileSync(nested, '更多');
  };
  await askSession(chat.sessionId!, {
    text: '生成文件',
    attachments: [],
    context: [],
    comments: [],
  });
  const entries = getWorkspaceState().entries;
  const paths = entries.map((item) => item.path);
  expect(paths).toContain(file);
  expect(paths).toContain(nested);
  // 随聊产出有落点：文件挂在「随聊产出」下面，不是散在根上
  const folder = entries.find((item) => item.name === '随聊产出');
  expect(folder?.path).toBe(chat.cwd!);
  expect(entries.find((item) => item.path === file)?.parentId).toBe(folder?.id);
});

it('变更快照失手时也会补登记：随聊生成的文件不会因此从资料里消失', async () => {
  state.configured = true;
  const chat = newSession(null, 'chat');
  const file = join(chat.cwd!, 'lost.md');
  // 快照拿不到文件清单（命令失败/超时/被截断）时，本轮变更就是空的。
  const spy = vi
    .spyOn(changes, 'captureDirectory')
    .mockResolvedValue({ files: {}, unreadable: [], warnings: [] } as never);
  state.onPrompt = () => {
    writeFileSync(file, '内容');
  };
  await askSession(chat.sessionId!, {
    text: '生成文件',
    attachments: [],
    context: [],
    comments: [],
  });
  expect(spy).toHaveBeenCalled();
  spy.mockRestore();
  const paths = getWorkspaceState().entries.map((item) => item.path);
  expect(paths).toContain(file);
});

it('prompt 失败仍冻结此前的文件修改，不吞掉原始错误', async () => {
  state.configured = true;
  const chat = newSession(null, 'chat');
  state.onPrompt = () => {
    writeFileSync(join(chat.cwd!, 'partial.txt'), 'partial');
    throw new Error('model failed');
  };
  await expect(
    askSession(chat.sessionId!, { text: '尝试', attachments: [], context: [], comments: [] }),
  ).rejects.toThrow('model failed');
  expect(await listSessionTurnChanges(chat.sessionId!)).toMatchObject([
    { runStatus: 'failed', files: [{ path: 'partial.txt', status: 'added' }] },
  ]);
});

it('用户停止仍冻结已产生的文件，并在删除会话时清理快照', async () => {
  state.configured = true;
  const chat = newSession(null, 'chat');
  state.onPrompt = () => {
    writeFileSync(join(chat.cwd!, 'stopped.txt'), 'partial');
    cancelRun(chat.sessionId!);
  };
  await askSession(chat.sessionId!, { text: '停止', attachments: [], context: [], comments: [] });
  const [turn] = await listSessionTurnChanges(chat.sessionId!);
  expect(turn).toMatchObject({
    runStatus: 'stopped',
    files: [{ path: 'stopped.txt', status: 'added' }],
  });
  await deleteSession(chat.sessionId!);
  expect(existsSync(join(state.root, 'chat-changes', chat.sessionId!))).toBe(false);
});

it('远程会话不读取同名本地目录，接口明确返回不可用', async () => {
  state.configured = true;
  state
    .db!.prepare(
      "INSERT INTO workspace_entries (id, parent_id, name, kind, local_path, remote_id, updated_at) VALUES ('remote-project', NULL, '远程', 'project', '/remote/project', 'remote-id', 'x')",
    )
    .run();
  const chat = newSession('remote-project', 'chat');
  await askSession(chat.sessionId!, {
    text: '读取远程',
    attachments: [],
    context: [],
    comments: [],
  });
  expect(await readSessionUncommittedChanges(chat.sessionId!)).toMatchObject({
    available: false,
    reason: 'remote',
  });
  expect(await listSessionTurnChanges(chat.sessionId!)).toMatchObject([
    { state: 'unavailable', files: [] },
  ]);
});

it('快照失败不阻止模型运行，结果明确标记 unavailable', async () => {
  state.configured = true;
  const chat = newSession(null, 'chat');
  vi.spyOn(changes, 'captureDirectory').mockRejectedValueOnce(new Error('scan failed'));
  await askSession(chat.sessionId!, {
    text: '继续回答',
    attachments: [],
    context: [],
    comments: [],
  });
  expect(state.prompts).toHaveLength(1);
  expect(await listSessionTurnChanges(chat.sessionId!)).toMatchObject([
    { state: 'unavailable', warnings: ['scan failed'] },
  ]);
});

it('sends document-only messages as file references instead of decoding binary bytes into the prompt', async () => {
  state.configured = true;
  const bytes = Buffer.from([80, 75, 3, 4, 255, 0]);
  const document = stageChatMedia('汇报.pptx.pptx', bytes);
  const attachment = readChatAttachment(document.id);
  if (!('path' in attachment)) throw new Error('expected document file');
  const chat = newSession(null, 'chat');
  const response = await askSession(chat.sessionId!, {
    text: '',
    attachments: [document.id],
    context: [],
    comments: [],
  });
  expect(state.prompts[0]).toContain('document-reading skill');
  expect(state.prompts[0]).toContain(JSON.stringify(attachment.path));
  expect(state.prompts[0]).not.toContain(bytes.toString('utf8'));
  expect(response.messages[0]).toMatchObject({
    role: 'user',
    attachments: [{ name: document.name, id: document.id }],
  });
  expect(readFileSync(attachment.path).equals(bytes)).toBe(true);
  expect(() => readChatAttachment(document.id)).toThrow('不存在');
});

it('continues to inline ordinary text attachment contents', async () => {
  state.configured = true;
  const attachment = stageChatMedia('notes.txt', Buffer.from('普通文本附件'));
  const chat = newSession(null, 'chat');
  await askSession(chat.sessionId!, {
    text: '总结',
    attachments: [attachment.id],
    context: [],
    comments: [],
  });
  expect(state.prompts[0]).toContain('<attachment name="notes.txt">\n普通文本附件\n</attachment>');
});

it('只带回复评论也能发送：评论进 prompt，历史消息还原为结构化评论', async () => {
  state.configured = true;
  const chat = newSession(null, 'chat');
  const comments = [
    { quote: '复杂度是 O(n²)', comment: '为什么不是 O(n log n)？' },
    { quote: '用哈希表', comment: '' },
  ];
  const response = await askSession(chat.sessionId!, {
    text: '',
    attachments: [],
    context: [],
    comments,
  });
  expect(state.prompts[0]).toContain(
    '<comment>\n<quote>\n复杂度是 O(n²)\n</quote>\n为什么不是 O(n log n)？\n</comment>',
  );
  expect(state.prompts[0]).toContain('<comment>\n<quote>\n用哈希表\n</quote>\n\n</comment>');
  expect(response.messages[0]).toMatchObject({ role: 'user', content: '', comments });
});

const assistant = (content: unknown[], extra: object = {}) =>
  ({
    role: 'assistant',
    content,
    api: 'openai-completions',
    provider: 'ti-agent',
    model: 'm',
    usage: {},
    stopReason: 'toolUse',
    timestamp: 20,
    ...extra,
  }) as unknown as AgentMessage;

describe('projectMessages', () => {
  it('一轮内的思考、工具与正文合成一条回复，工具结果按 id 回填', () => {
    const messages = [
      { role: 'user', content: '改一下 a.txt', timestamp: 10 },
      assistant([
        { type: 'thinking', thinking: '先读文件' },
        { type: 'toolCall', id: 't1', name: 'read', arguments: { path: 'a.txt' } },
      ]),
      {
        role: 'toolResult',
        toolCallId: 't1',
        toolName: 'read',
        content: [{ type: 'text', text: 'alpha' }],
        isError: false,
        timestamp: 30,
      },
      assistant([{ type: 'text', text: '改好了' }], { stopReason: 'stop', timestamp: 40 }),
    ] as AgentMessage[];
    const [user, reply] = projectMessages(messages);
    expect(user).toMatchObject({ role: 'user', content: '改一下 a.txt' });
    expect(reply).toMatchObject({ role: 'assistant', content: '改好了', startedAt: 10 });
    expect(reply!.parts!.map((part) => part.type)).toEqual(['reasoning', 'tools', 'text']);
    expect(reply!.toolResults![0]).toMatchObject({
      name: 'read',
      input: { path: 'a.txt' },
      output: { text: 'alpha' },
      finishedAt: 30,
    });
  });

  it('工具结果里的图片本体透传到 output.image，供轨迹预览', () => {
    const messages = [
      { role: 'user', content: '读一下 05.jpg', timestamp: 10 },
      assistant([{ type: 'toolCall', id: 't1', name: 'read', arguments: { path: '05.jpg' } }]),
      {
        role: 'toolResult',
        toolCallId: 't1',
        toolName: 'read',
        content: [
          { type: 'text', text: 'Read image file [image/jpeg]' },
          { type: 'image', mimeType: 'image/jpeg', data: 'aGVsbG8=' },
        ],
        isError: false,
        timestamp: 30,
      },
    ] as AgentMessage[];
    const [, reply] = projectMessages(messages);
    expect(reply!.toolResults![0]!.output).toEqual({
      text: 'Read image file [image/jpeg]',
      image: { mimeType: 'image/jpeg', data: 'aGVsbG8=' },
    });
  });

  it('用户消息的 TI Agent 元数据前缀不进展示，引用与图片还原到消息字段', () => {
    const meta = { body: '看看这个', sources: [{ key: 'D:/p/a.md', title: 'D:/p/a.md' }] };
    const [user] = projectMessages([
      {
        role: 'user',
        content: `<ti-agent-meta>${JSON.stringify(meta)}</ti-agent-meta>\n用户引用了这些文件……看看这个`,
        timestamp: 1,
      },
    ] as AgentMessage[]);
    expect(user).toMatchObject({ content: '看看这个', sources: meta.sources });
  });

  it('模型报错的回复标记中断并给出原因', () => {
    const [, reply] = projectMessages([
      { role: 'user', content: 'hi', timestamp: 1 },
      assistant([], { stopReason: 'error', errorMessage: '401: unauthorized' }),
    ] as AgentMessage[]);
    expect(reply).toMatchObject({ interrupted: true });
    expect(reply!.content).toContain('401');
  });

  it('运行中：末条为用户消息时补占位回复，回复不带 finishedAt', () => {
    const projected = projectMessages(
      [{ role: 'user', content: 'hi', timestamp: 5 }] as AgentMessage[],
      undefined,
      true,
    );
    expect(projected.at(-1)).toMatchObject({ role: 'assistant', startedAt: 5 });
    expect(projected.at(-1)!.finishedAt).toBeUndefined();
  });
});

describe('崩溃恢复', () => {
  it('一轮结束打一个检查点', async () => {
    state.configured = true;
    // 检查点是试验功能，默认关闭：这里显式打开总开关与子项。
    state
      .db!.prepare(
        "INSERT OR REPLACE INTO workspace_settings VALUES ('experimental-features', '1')",
      )
      .run();
    state
      .db!.prepare(
        "INSERT OR REPLACE INTO workspace_settings VALUES ('experimental-checkpoint', '1')",
      )
      .run();
    const chat = newSession(null, 'chat');
    checkpoint.create.mockClear();
    await askSession(chat.sessionId!, { text: '继续', attachments: [], context: [], comments: [] });
    expect(checkpoint.create).toHaveBeenCalledTimes(1);
    expect(checkpoint.create.mock.calls[0]![2]).toContain('继续');
  });

  it('上一轮没跑完：会话里明确标出中断，重开一轮后不再标', async () => {
    state.configured = true;
    const chat = newSession(null, 'chat');
    await askSession(chat.sessionId!, { text: '继续', attachments: [], context: [], comments: [] });
    // 模拟崩溃：运行状态标记留在原地没被清掉。
    mkdirSync(join(state.root, 'runs'), { recursive: true });
    writeFileSync(join(state.root, 'runs', `${chat.sessionId}.json`), '{}');
    recoverInterruptedSessions();
    const interrupted = openSession(chat.sessionId!).messages.at(-1)!;
    expect(interrupted).toMatchObject({ role: 'assistant', interrupted: true });
    expect(interrupted.content).toContain('本次执行中断');
    // 再开一轮就恢复正常：上一轮的中断标记不再跟着。
    await askSession(chat.sessionId!, { text: '再来', attachments: [], context: [], comments: [] });
    expect(openSession(chat.sessionId!).messages.at(-1)!.interrupted).toBeUndefined();
  });
});

describe('试验功能：总开关关着时子项一律不生效', () => {
  /** 打开试验功能的总开关。 */
  function enableMaster() {
    state
      .db!.prepare('INSERT OR REPLACE INTO workspace_settings VALUES (?, ?)')
      .run('experimental-features', '1');
  }

  /** 关掉试验功能的总开关（它现在默认开着，要显式关）。 */
  function disableMaster() {
    state
      .db!.prepare('INSERT OR REPLACE INTO workspace_settings VALUES (?, ?)')
      .run('experimental-features', '0');
  }

  /** 打开试验功能的子项（总开关不动）。 */
  function enableSubs(...keys: string[]) {
    for (const key of keys) {
      state
        .db!.prepare('INSERT OR REPLACE INTO workspace_settings VALUES (?, ?)')
        .run(`experimental-${key}`, '1');
    }
  }

  const ask = (sessionId: string) =>
    askSession(sessionId, { text: '继续', attachments: [], context: [], comments: [] });

  /** 假会话里发一个工具事件：本轮调过什么工具，验证回路靠它决定要不要验。 */
  function useTool(name: string) {
    state.onPrompt = async () => {
      state.onEvent?.({
        type: 'tool_execution_start',
        toolCallId: `t-${name}`,
        toolName: name,
        args: {},
      });
    };
  }

  it('子项开着但总开关关着：检查点、验证回路、索引刷新都不做', async () => {
    state.configured = true;
    disableMaster();
    enableSubs('checkpoint', 'verifier', 'context-strategy');
    const chat = newSession(null, 'chat');
    checkpoint.create.mockClear();
    useTool('write');
    await ask(chat.sessionId!);
    expect(checkpoint.create).not.toHaveBeenCalled();
    expect(verifier.run).not.toHaveBeenCalled();
    await runSessionCommand(chat.sessionId!, 'compact', '');
    expect(repoIndex.refresh).not.toHaveBeenCalled();
  });

  it('总开关与子项都开着：检查点、验证回路、索引刷新都做', async () => {
    state.configured = true;
    enableMaster();
    enableSubs('checkpoint', 'verifier', 'context-strategy');
    const chat = newSession(null, 'chat');
    checkpoint.create.mockClear();
    useTool('write');
    await ask(chat.sessionId!);
    expect(checkpoint.create).toHaveBeenCalledTimes(1);
    expect(verifier.run).toHaveBeenCalledTimes(1);
    await runSessionCommand(chat.sessionId!, 'compact', '');
    expect(repoIndex.refresh).toHaveBeenCalledTimes(1);
  });

  it('只读不改的一轮不验：项目原本就红着的测试不该算到这一轮头上', async () => {
    state.configured = true;
    enableMaster();
    enableSubs('verifier');
    const chat = newSession(null, 'chat');
    verifier.run.mockClear();
    useTool('read');
    await ask(chat.sessionId!);
    expect(verifier.run).not.toHaveBeenCalled();
  });

  it('用量与成本：子项没开时不算花费与检索统计', async () => {
    state.configured = true;
    state.stats = {
      contextUsage: { tokens: 100, contextWindow: 1000, percent: 10 },
      tokens: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, total: 15 },
    };
    const chat = newSession(null, 'chat');
    await ask(chat.sessionId!);
    expect(openSession(chat.sessionId!).contextUsage?.behavior).toBeUndefined();

    enableMaster();
    enableSubs('usage-cost');
    await ask(chat.sessionId!);
    expect(openSession(chat.sessionId!).contextUsage?.behavior).toEqual({
      tools: 0,
      searches: 0,
      hits: 0,
      gaps: 0,
    });
  });
});

describe('会话归属与 cwd', () => {
  it('项目会话的 cwd 是项目目录；空会话入口每个项目只有一个', () => {
    state
      .db!.prepare(
        "INSERT INTO workspace_entries (id, parent_id, name, kind, local_path, remote_id, updated_at) VALUES ('p1', NULL, '课题', 'project', ?, NULL, 'x')",
      )
      .run(state.root);
    const first = newSession('p1', 'library');
    expect(first).toMatchObject({ projectId: 'p1', cwd: state.root });
    // 项目会话不认 scope：换个 scope 也复用同一个空会话入口。
    expect(newSession('p1', 'chat').sessionId).toBe(first.sessionId);
    expect(openSession(first.sessionId!).projectId).toBe('p1');
  });

  it('随聊会话的 cwd 是存储目录下 chat-sessions/<id> 的私有目录，目录随即建好', () => {
    const chat = newSession(null, 'chat');
    const dir = join(state.root, 'TI Agent', 'chat-sessions', chat.sessionId!);
    expect(chat.cwd).toBe(dir);
    expect(statSync(dir).isDirectory()).toBe(true);
    expect(newSession(null, 'chat').sessionId).toBe(chat.sessionId);
    expect(openSession(chat.sessionId!).cwd).toBe(dir);
  });

  it('资料页会话的 cwd 是工作区根（与左侧目录树一致），缺失时建好', () => {
    const workspace = join(state.root, 'TI Agent', 'workspace');
    expect(existsSync(workspace)).toBe(false);
    const library = newSession(null, 'library');
    expect(library).toMatchObject({ projectId: null, cwd: workspace });
    expect(statSync(workspace).isDirectory()).toBe(true);
    expect(state.db!.prepare('SELECT cwd FROM sessions WHERE id=?').get(library.sessionId)).toEqual(
      { cwd: workspace },
    );
  });

  it('资料页与随聊的空会话不互相复用，cwd 为 NULL 的通用会话两边都不用', () => {
    state
      .db!.prepare(
        `INSERT INTO sessions (id, project_id, file, cwd, created_at, updated_at)
         VALUES ('old-chat', NULL, '', NULL, 'x', 'x')`,
      )
      .run();
    const chat = newSession(null, 'chat');
    const library = newSession(null, 'library');
    expect(chat.sessionId).not.toBe('old-chat');
    expect(library.sessionId).not.toBe('old-chat');
    expect(library.sessionId).not.toBe(chat.sessionId);
    expect(newSession(null, 'chat').sessionId).toBe(chat.sessionId);
    expect(newSession(null, 'library').sessionId).toBe(library.sessionId);
  });

  it('新项目会话的 cwd 仍解析到项目目录，库里的 cwd 保持 NULL', () => {
    state
      .db!.prepare(
        "INSERT INTO workspace_entries (id, parent_id, name, kind, local_path, remote_id, updated_at) VALUES ('p1', NULL, '课题', 'project', ?, NULL, 'x')",
      )
      .run(state.root);
    const session = newSession('p1', 'chat');
    expect(session.cwd).toBe(state.root);
    expect(state.db!.prepare('SELECT cwd FROM sessions WHERE id=?').get(session.sessionId)).toEqual(
      { cwd: null },
    );
  });

  it('cwd 为 NULL 时项目会话取项目目录，通用会话（如项目降格后）取工作区根', () => {
    state
      .db!.prepare(
        "INSERT INTO workspace_entries (id, parent_id, name, kind, local_path, remote_id, updated_at) VALUES ('p1', NULL, '课题', 'project', ?, NULL, 'x')",
      )
      .run(state.root);
    state
      .db!.prepare(
        `INSERT INTO sessions (id, project_id, file, cwd, created_at, updated_at)
         VALUES ('old-project', 'p1', '', NULL, 'x', 'x'), ('old-chat', NULL, '', NULL, 'x', 'x')`,
      )
      .run();
    expect(openSession('old-project').cwd).toBe(state.root);
    expect(openSession('old-chat').cwd).toBe(join(state.root, 'TI Agent', 'workspace'));
  });

  it('项目目录不存在时拒绝新建会话，不回退到其他目录', () => {
    state
      .db!.prepare(
        "INSERT INTO workspace_entries (id, parent_id, name, kind, local_path, remote_id, updated_at) VALUES ('p2', NULL, '丢失', 'project', ?, NULL, 'x')",
      )
      .run(join(state.root, 'missing'));
    expect(() => newSession('p2', 'chat')).toThrow('项目目录不存在');
  });

  it('非项目条目不能作为会话归属', () => {
    expect(() => newSession('nope', 'chat')).toThrow('项目不存在');
  });
});

it('扩展命令原样交给 Pi，本轮不发消息时不沿用上一轮的失败结果', async () => {
  state.configured = true;
  const chat = newSession(null, 'chat');
  // 上一轮以模型报错结束。
  state.messages.push({
    role: 'assistant',
    content: [],
    stopReason: 'error',
    errorMessage: 'old failure',
    timestamp: Date.now(),
  } as unknown as AgentMessage);
  // 扩展命令自己处理，不往会话里写消息。
  state.onPrompt = () => {
    state.messages.pop();
  };
  await askSession(chat.sessionId!, {
    text: '/ext-deploy now',
    attachments: [],
    context: [],
    comments: [],
  });
  expect(state.prompts.at(-1)).toBe('/ext-deploy now');
  const turns = await listSessionTurnChanges(chat.sessionId!);
  expect(turns.at(-1)?.runStatus).toBe('completed');
});

describe('会话命令', () => {
  const titleOf = (id: string) =>
    (state.db!.prepare('SELECT title FROM sessions WHERE id=?').get(id) as { title: string }).title;

  it('/name 改标题（截到 60 字），没给标题时报出用法', async () => {
    const chat = newSession(null, 'chat');
    await runSessionCommand(chat.sessionId!, 'name', '  课程周报  ');
    expect(titleOf(chat.sessionId!)).toBe('课程周报');
    await runSessionCommand(chat.sessionId!, 'name', '长'.repeat(80));
    expect(titleOf(chat.sessionId!)).toHaveLength(60);
    await expect(runSessionCommand(chat.sessionId!, 'name', '')).rejects.toThrow('用法：/name');
  });

  it('/name 改过的标题，首条消息不再覆盖', async () => {
    state.configured = true;
    const chat = newSession(null, 'chat');
    await runSessionCommand(chat.sessionId!, 'name', '我的标题');
    await askSession(chat.sessionId!, {
      text: '第一句话',
      attachments: [],
      context: [],
      comments: [],
    });
    expect(titleOf(chat.sessionId!)).toBe('我的标题');
  });

  it('/reload 结束当前实例并立刻按新配置重建；没配模型时只结束', async () => {
    state.configured = true;
    const chat = newSession(null, 'chat');
    await askSession(chat.sessionId!, { text: '你好', attachments: [], context: [], comments: [] });
    expect(state.opened).toBe(1);
    await runSessionCommand(chat.sessionId!, 'reload', '');
    expect(state.disposed).toBe(1);
    expect(state.opened).toBe(2);

    state.configured = false;
    await runSessionCommand(chat.sessionId!, 'reload', '');
    expect(state.disposed).toBe(2);
    expect(state.opened).toBe(2);
  });

  it('/compact 带上说明与交接单交给 Pi；常见失败换成能看懂的说明；用户取消不算失败', async () => {
    state.configured = true;
    const chat = newSession(null, 'chat');
    await runSessionCommand(chat.sessionId!, 'compact', '保留接口设计的结论');
    await runSessionCommand(chat.sessionId!, 'compact', '');
    // 交接单清单是压缩摘要要保住的东西（改过的文件、函数名、检查结果）。
    expect(state.compactCalls[0]).toContain('保留接口设计的结论');
    expect(state.compactCalls[0]).toContain('文件');
    expect(state.compactCalls[1]).toContain('文件');

    state.compact = async () => {
      throw new Error('Nothing to compact (session too small)');
    };
    await expect(runSessionCommand(chat.sessionId!, 'compact', '')).rejects.toThrow(
      '对话还太短，没有可压缩的内容',
    );
    state.compact = async () => {
      throw new Error('provider exploded');
    };
    await expect(runSessionCommand(chat.sessionId!, 'compact', '')).rejects.toThrow(
      '压缩失败：provider exploded',
    );
    state.compact = async () => {
      throw new Error('Compaction cancelled');
    };
    await expect(runSessionCommand(chat.sessionId!, 'compact', '')).resolves.toMatchObject({
      sessionId: chat.sessionId,
    });
  });

  it('回答进行中不执行命令，也不打断它', async () => {
    state.configured = true;
    const chat = newSession(null, 'chat');
    let finish!: () => void;
    state.onPrompt = () => new Promise<void>((resolve) => (finish = resolve));
    const ask = askSession(chat.sessionId!, {
      text: '慢慢想',
      attachments: [],
      context: [],
      comments: [],
    });
    // 全量并发跑 292 个 worker 时，默认 1 秒等不到落库：放宽到 10 秒，失败才是真失败。
    await vi.waitFor(() => expect(state.prompts).toHaveLength(1), { timeout: 10_000 });
    await expect(runSessionCommand(chat.sessionId!, 'compact', '')).rejects.toThrow(
      '请等待当前回答完成',
    );
    await expect(runSessionCommand(chat.sessionId!, 'reload', '')).rejects.toThrow(
      '请等待当前回答完成',
    );
    expect(state.compactCalls).toEqual([]);
    expect(state.disposed).toBe(0);
    finish();
    await ask;
  });

  it('压缩期间配置变了：不中止压缩，压缩完再丢弃实例；期间发消息给出说明', async () => {
    state.configured = true;
    const chat = newSession(null, 'chat');
    let finish!: () => void;
    state.compact = () => {
      state.compacting = true;
      return new Promise<void>((resolve) => (finish = resolve)).finally(() => {
        state.compacting = false;
      });
    };
    const compact = runSessionCommand(chat.sessionId!, 'compact', '');
    await vi.waitFor(() => expect(state.compacting).toBe(true));
    invalidateSessions();
    expect(state.disposed).toBe(0);
    await expect(
      askSession(chat.sessionId!, { text: '插一句', attachments: [], context: [], comments: [] }),
    ).rejects.toThrow('正在压缩上下文');
    finish();
    await compact;
    await vi.waitFor(() => expect(state.disposed).toBe(1));
  });
});

describe('上下文用量', () => {
  const stats = (tokens: number | null) => ({
    contextUsage: {
      tokens,
      contextWindow: 200_000,
      percent: tokens === null ? null : (tokens / 200_000) * 100,
    },
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  });

  it('压缩后实际用量未知时显示估计值，有了实际用量就不再用它', () => {
    expect(contextUsageView(stats(null) as never, 30_000)).toMatchObject({
      tokens: 30_000,
      percent: 15,
      estimated: true,
    });
    expect(contextUsageView(stats(null) as never)).toMatchObject({ tokens: null, percent: null });
    const actual = contextUsageView(stats(50_000) as never, 30_000);
    expect(actual).toMatchObject({ tokens: 50_000, percent: 25 });
    expect(actual?.estimated).toBeUndefined();
  });
});

describe('会话级模型', () => {
  const ask = (id: string, text = '你好') =>
    askSession(id, { text, attachments: [], context: [], comments: [] });

  it('切换只影响本会话；新会话沿用最近发过消息的会话', async () => {
    state.configured = true;
    const a = newSession(null, 'chat').sessionId!;
    await ask(a);
    const b = newSession(null, 'chat').sessionId!;
    await ask(b);
    expect((await setSessionModel(a, 'p1', 'm2')).model).toBe('m2');
    expect(openSession(b).model).toBe('m');
    await ask(a);
    expect(newSession(null, 'chat').model).toBe('m2');
  });

  it('空闲实例就地切换，运行中的一轮用原模型、结束后才按新选择重建', async () => {
    state.configured = true;
    const id = newSession(null, 'chat').sessionId!;
    await ask(id);
    await setSessionModel(id, 'p1', 'm2');
    expect(state.modelSwitches).toEqual(['m2']);

    let finish!: () => void;
    state.onPrompt = () => new Promise<void>((resolve) => (finish = resolve));
    const running = ask(id, '慢慢想');
    await vi.waitFor(() => expect(state.prompts).toHaveLength(2));
    await setSessionModel(id, 'p1', 'm');
    expect(state.modelSwitches).toEqual(['m2']);
    finish();
    await running;
    expect(state.disposed).toBe(1);
    expect(openSession(id).model).toBe('m');
  });

  it('提供商停用后会话保留原选择但不能发送，另选模型后恢复', async () => {
    state.configured = true;
    const id = newSession(null, 'chat').sessionId!;
    await ask(id);
    invalidateSessions();
    state.providers.push({ ...state.providers[0]!, id: 'p2', name: 'other' });
    state.providers[0]!.enabled = false;
    expect(openSession(id)).toMatchObject({ providerId: 'p1', model: 'm', modelUnavailable: true });
    await expect(ask(id)).rejects.toThrow('另选模型');
    await expect(setSessionModel(id, 'p1', 'm')).rejects.toThrow('已停用');
    await setSessionModel(id, 'p2', 'm');
    await ask(id);
    expect(openSession(id)).toMatchObject({ providerId: 'p2', modelUnavailable: false });
  });
});

describe('路由策略与故障降级', () => {
  const ask = (id: string, text = '你好') =>
    askSession(id, { text, attachments: [], context: [], comments: [] });

  const setPolicy = (policy: string) =>
    state
      .db!.prepare('INSERT OR REPLACE INTO workspace_settings VALUES (?, ?)')
      .run('routing-policy', policy);

  const twoProviders = () => {
    state.providers = [
      {
        id: 'p1',
        name: '云端甲',
        baseUrl: 'https://a.example/v1',
        apiKey: 'k',
        models: ['m'],
        presetId: null,
        enabled: true,
      },
      {
        id: 'p2',
        name: '云端乙',
        baseUrl: 'https://b.example/v1',
        apiKey: 'k',
        models: ['m2'],
        presetId: null,
        enabled: true,
      },
    ];
  };

  it('端点不通时换一家重试一次，并说明换给了谁', async () => {
    state.configured = true;
    twoProviders();
    setPolicy('local-first');
    const sent: { channel: string; payload: { notice?: string } }[] = [];
    subscribeChat({
      send: (channel: string, payload: { notice?: string }) => sent.push({ channel, payload }),
      isDestroyed: () => false,
      once: () => {},
    } as never);
    const id = newSession(null, 'chat').sessionId!;
    state.failWith = 'fetch failed';
    await ask(id);
    // 重发了一次，换到了第二家，失败的那家进了熔断。
    expect(state.prompts).toHaveLength(2);
    // 重发之前旧流必须已经收尾：prompt → abort → prompt。
    expect(state.order).toEqual(['prompt', 'abort', 'prompt']);
    expect(state.modelSwitches).toEqual(['m2']);
    expect(state.unhealthy.has('p1')).toBe(true);
    // 换家会把内容带给另一家服务商：这句提示要让用户看见。
    const notice = sent.find((item) => item.payload.notice)?.payload.notice;
    expect(notice).toContain('云端乙');
    expect(notice).toContain('云端甲');
  });

  it('手动策略下不自动换家', async () => {
    state.configured = true;
    twoProviders();
    setPolicy('manual');
    const id = newSession(null, 'chat').sessionId!;
    state.failWith = 'fetch failed';
    await ask(id);
    expect(state.prompts).toHaveLength(1);
    expect(state.modelSwitches).toEqual([]);
    expect(state.unhealthy.size).toBe(0);
  });

  it('手动选过模型的会话不参与降级', async () => {
    state.configured = true;
    twoProviders();
    setPolicy('local-first');
    const id = newSession(null, 'chat').sessionId!;
    await ask(id);
    await setSessionModel(id, 'p1', 'm');
    state.failWith = 'fetch failed';
    await ask(id);
    expect(state.prompts).toHaveLength(2);
    expect(state.unhealthy.size).toBe(0);
  });
});
