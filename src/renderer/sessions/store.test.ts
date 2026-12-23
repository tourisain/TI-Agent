// @vitest-environment jsdom
// 会话镜像的两条行为契约：
// 1. 全量快照里没变的消息复用旧对象 —— 否则 memo 失效，长会话每轮都重渲整条线程。
// 2. 关掉流式输出时不渲染中间帧，等终态的全量推送。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceChat } from '../../shared/api';

const { refreshMock } = vi.hoisted(() => ({ refreshMock: vi.fn(async () => {}) }));

vi.mock('../workbench/layout-store', () => ({
  useWorkbenchLayout: { getState: () => ({ root: {} }) },
}));
vi.mock('../workbench/layout-schema', () => ({ walkGroups: () => [] }));
vi.mock('../workspace/store', () => ({
  useWorkspaceStore: { getState: () => ({ refresh: refreshMock }) },
}));

import {
  chatChromeFields,
  initSessionsMirror,
  keepToolOutputs,
  sameMessage,
  useSessions,
} from './store';
import { useChatPreferences } from '../app/chat-preferences';

type ChatMessage = WorkspaceChat['messages'][number];

function assistant(content: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return {
    role: 'assistant',
    content,
    parts: [],
    toolResults: [],
    startedAt: 1,
    finishedAt: 2,
    ...extra,
  } as ChatMessage;
}

describe('消息身份复用', () => {
  it('内容没变就是同一份', () => {
    expect(sameMessage(assistant('答'), assistant('答'))).toBe(true);
  });

  it('正文变了就不是', () => {
    expect(sameMessage(assistant('答'), assistant('答了'))).toBe(false);
  });

  it('结束时间变了就不是', () => {
    expect(sameMessage(assistant('答'), assistant('答', { finishedAt: 3 }))).toBe(false);
  });

  it('工具输出变长了就不是', () => {
    const withTool = (length: number) =>
      assistant('答', {
        toolResults: [
          {
            id: 't1',
            name: 'bash',
            input: {},
            output: { text: 'x'.repeat(length) },
            startedAt: 1,
          },
        ],
      } as Partial<ChatMessage>);
    expect(sameMessage(withTool(3), withTool(3))).toBe(true);
    expect(sameMessage(withTool(3), withTool(30))).toBe(false);
  });

  it('快照里没变的历史消息复用旧对象，变了的那条换新的', () => {
    const before = assistant('第一条');
    useSessions.getState().putChat('s1', {
      messages: [before],
      projectId: null,
      running: false,
    } as unknown as WorkspaceChat);
    useSessions.getState().putChat('s1', {
      messages: [assistant('第一条'), assistant('第二条')],
      projectId: null,
      running: false,
    } as unknown as WorkspaceChat);
    const messages = useSessions.getState().chats['s1']!.messages;
    expect(messages[0]).toBe(before);
    expect(messages[1]!.content).toBe('第二条');
  });
});

describe('会话外壳字段（流式帧不带动整页与输入区重渲）', () => {
  const fixture = (overrides: Partial<WorkspaceChat> = {}) =>
    ({
      sessionId: 's1',
      projectId: null,
      cwd: null,
      configured: true,
      providerId: null,
      providerName: null,
      model: 'm',
      modelUnavailable: false,
      effortLevels: [],
      effort: null,
      approvalMode: 'auto',
      messages: [assistant('答')],
      ...overrides,
    }) as WorkspaceChat;

  it('只改末条消息正文时外壳一致', () => {
    expect(chatChromeFields(fixture())).toEqual(
      chatChromeFields(fixture({ messages: [assistant('答得更长一些')] })),
    );
  });

  it('消息条数、运行状态、工具与用量变化都算不同', () => {
    const base = chatChromeFields(fixture());
    expect(
      chatChromeFields(fixture({ messages: [assistant('答'), assistant('再答')] })),
    ).not.toEqual(base);
    expect(chatChromeFields(fixture({ running: true }))).not.toEqual(base);
    expect(chatChromeFields(fixture({ activeTool: 'bash' }))).not.toEqual(base);
    expect(
      chatChromeFields(
        fixture({
          contextUsage: {
            tokens: 10,
            contextWindow: 100,
            percent: 10,
          },
        }),
      ),
    ).not.toEqual(base);
  });
});

describe('流式帧回填已结束工具的输出', () => {
  it('流式帧丢了 output 的已结束步骤，从上一份消息按 id 补回来；运行中的步骤以新值为准', () => {
    const old = assistant('答', {
      toolResults: [
        { id: 'a', name: 'read', input: {}, output: { text: '旧输出' }, finishedAt: 3 },
        { id: 'b', name: 'bash', input: {}, output: { text: '旧的一部分' } },
      ],
    } as Partial<ChatMessage>);
    const next = assistant('答', {
      toolResults: [
        { id: 'a', name: 'read', input: {}, finishedAt: 3 },
        { id: 'b', name: 'bash', input: {}, output: { text: '旧的一部分 + 新增' } },
      ],
    } as Partial<ChatMessage>);
    const filled = keepToolOutputs(old, next);
    expect(filled.toolResults![0]!.output?.text).toBe('旧输出');
    expect(filled.toolResults![1]!.output?.text).toBe('旧的一部分 + 新增');
  });
});

describe('流式输出开关', () => {
  beforeEach(() => {
    useChatPreferences.getState().setStreamOutput(true);
  });

  it('默认开着', () => {
    expect(useChatPreferences.getState().streamOutput).toBe(true);
  });

  it('关掉后记在本地，重开还在', () => {
    useChatPreferences.getState().setStreamOutput(false);
    expect(localStorage.getItem('ti-agent.chat.stream-output')).toBe('false');
  });
});

describe('回合结束刷新资料树', () => {
  it('一轮从运行到结束就刷一次资料', () => {
    const updates: ((sessionId: string, chat: WorkspaceChat) => void)[] = [];
    (window as unknown as { tiAgent: unknown }).tiAgent = {
      session: {
        onSessionUpdate: (cb: (sessionId: string, chat: WorkspaceChat) => void) => {
          updates.push(cb);
          return () => {};
        },
        onStream: () => () => {},
      },
    };
    initSessionsMirror();
    const running = {
      messages: [assistant('答')],
      projectId: null,
      running: true,
    } as unknown as WorkspaceChat;
    useSessions.getState().putChat('s1', running);
    updates[0]!('s1', { ...running, running: false } as unknown as WorkspaceChat);
    expect(refreshMock).toHaveBeenCalledTimes(1);
    delete (window as unknown as { tiAgent?: unknown }).tiAgent;
  });
});
