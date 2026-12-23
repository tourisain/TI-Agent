import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type {
  AgentToolOutput,
  ChatSessionSummary,
  ChatStreamEvent,
  ChatStreamGrowth,
  WorkspaceChat,
} from '../../shared/api';
import { useChatPreferences } from '../app/chat-preferences';
import { useWorkspaceStore } from '../workspace/store';
import { useWorkbenchLayout } from '../workbench/layout-store';
import { walkGroups } from '../workbench/layout-schema';

// 会话列表镜像：会话事实（chat_sessions 表）在 main，本模块数据全来自 session:list 与
// session:on-update，只读不发起执行（「打开视图不启动执行」）。

/** 会话池键：projectId 为 null（通用池）时用占位符；projectId 为 UUID，不会与其冲突。 */
export function poolKey(projectId: string | null): string {
  return projectId ?? 'general';
}

interface SessionsState {
  /** 按池缓存的基础会话摘要列表（query 为空），供导航与切换条共用。 */
  lists: Record<string, ChatSessionSummary[]>;
  /** sessionId → 最新快照缓存：session:on-update 推送与 open/ask 结果都写这里。 */
  chats: Record<string, WorkspaceChat>;
  /** 重读某池的基础列表（session:list）。 */
  refresh: (projectId: string | null) => Promise<void>;
  putChat: (sessionId: string, chat: WorkspaceChat) => void;
  /** 会话删除后清出镜像（on-update 不会为已删会话推送）。 */
  forgetSession: (sessionId: string) => void;
}

export const useSessions = create<SessionsState>((set) => ({
  lists: {},
  chats: {},
  refresh: async (projectId) => {
    if (typeof window === 'undefined' || !window.tiAgent) return;
    const sessions = await window.tiAgent.session.list(projectId, '');
    set((state) => ({ lists: { ...state.lists, [poolKey(projectId)]: sessions } }));
  },
  putChat: (sessionId, chat) =>
    set((state) => {
      const previous = state.chats[sessionId];
      const messages = chat.messages.map((message, index) => {
        const old = previous?.messages[index];
        return old && sameMessage(old, message) ? old : message;
      });
      return { chats: { ...state.chats, [sessionId]: { ...chat, messages } } };
    }),
  forgetSession: (sessionId) =>
    set((state) => {
      const chats = { ...state.chats };
      delete chats[sessionId];
      const lists: Record<string, ChatSessionSummary[]> = {};
      for (const [key, list] of Object.entries(state.lists))
        lists[key] = list.filter((item) => item.id !== sessionId);
      return { chats, lists };
    }),
}));

type ChatMessage = WorkspaceChat['messages'][number];

/**
 * 两条消息是不是同一份内容：没变就复用旧对象。
 *
 * 全量快照（session:on-update）每次都把消息换成新对象，memo 化的消息组件于是全部重渲，
 * 每条 markdown 重新解析一遍 —— 长会话里一轮问答能触发几十次，长代码生成时尤其明显。
 * 复用对象身份后，没动的历史消息直接跳过重渲。
 *
 * 判据只认「内容变了」的字段：正文、工具输出的长度（输出只增不减）、结束时间。
 */
export function sameMessage(previous: ChatMessage | undefined, next: ChatMessage): boolean {
  if (!previous || previous.role !== next.role) return false;
  if (previous.startedAt !== next.startedAt || previous.finishedAt !== next.finishedAt)
    return false;
  if (previous.content !== next.content) return false;
  if (previous.parts?.length !== next.parts?.length) return false;
  const previousSteps = previous.toolResults ?? [];
  const nextSteps = next.toolResults ?? [];
  if (previousSteps.length !== nextSteps.length) return false;
  for (let index = 0; index < previousSteps.length; index += 1) {
    const left = previousSteps[index]!;
    const right = nextSteps[index]!;
    if (left.id !== right.id || left.finishedAt !== right.finishedAt) return false;
    if (left.output?.isError !== right.output?.isError) return false;
    if ((left.output?.text?.length ?? 0) !== (right.output?.text?.length ?? 0)) return false;
  }
  return true;
}

/**
 * 会话外壳字段（不含消息正文）：流式帧只改末条消息正文，外壳没变就不该带动整页与输入区重渲。
 * 消息条数变化（新消息、工具结果、压缩摘要）算结构变化；正文由 ChatThread 自己订阅完整快照。
 */
export function chatChromeFields(chat: WorkspaceChat): Record<string, unknown> {
  return {
    sessionId: chat.sessionId,
    projectId: chat.projectId,
    cwd: chat.cwd,
    projectTrust: chat.projectTrust ? JSON.stringify(chat.projectTrust) : '',
    running: chat.running ?? false,
    activeTool: chat.activeTool ?? '',
    compacting: chat.compacting ?? false,
    compactionProgress: chat.compactionProgress ? JSON.stringify(chat.compactionProgress) : '',
    configured: chat.configured,
    providerId: chat.providerId,
    providerName: chat.providerName,
    auto: chat.auto ?? false,
    approvalMode: chat.approvalMode,
    model: chat.model,
    modelUnavailable: chat.modelUnavailable,
    effortLevels: chat.effortLevels.join('\u0000'),
    effort: chat.effort ?? '',
    contextUsage: chat.contextUsage ? JSON.stringify(chat.contextUsage) : '',
    messageCount: chat.messages.length,
  };
}

/** 订阅会话外壳：只在 chatChromeFields 变化时重渲调用方；读当前完整快照（正文可能新一点，无害）。 */
export function useChatChrome(sessionId: string): WorkspaceChat | null {
  useSessions(
    useShallow((state) => {
      const chat = state.chats[sessionId];
      return chat ? chatChromeFields(chat) : null;
    }),
  );
  return useSessions.getState().chats[sessionId] ?? null;
}

/** 面板搜索直查（session:list 带查询词）：查询态属于调用方，结果不进镜像。 */
export function querySessions(
  projectId: string | null,
  query: string,
): Promise<ChatSessionSummary[]> {
  return typeof window !== 'undefined' && window.tiAgent
    ? window.tiAgent.session.list(projectId, query)
    : Promise.resolve([]);
}

let sessionUpdateSubscription: (() => void) | null = null;

/** 列表重读抖动（毫秒）：一轮问答里 on-update 会按工具边界多次到达，合并成一次查询。 */
const listRefreshDelayMs = 300;
let listRefreshTimer: ReturnType<typeof setTimeout> | null = null;

/** 标题（首条消息才写）与「最近优先」排序都只体现在列表里，推送本身不带列表，
 *  所以条数变化后重读该池；否则侧栏要等到新建会话或手动刷新才更新。 */
function scheduleListRefresh(projectId: string | null): void {
  if (listRefreshTimer !== null) clearTimeout(listRefreshTimer);
  listRefreshTimer = setTimeout(() => {
    listRefreshTimer = null;
    void useSessions
      .getState()
      .refresh(projectId)
      .catch(() => {});
  }, listRefreshDelayMs);
}

/** 资料树重读：随聊的私有目录不在资料树里，文件靠回合结束的登记进来，这里跟着刷一次。 */
function refreshWorkspaceTree(): void {
  void useWorkspaceStore
    .getState()
    .refresh()
    .catch(() => {});
}

/** 订阅 session:on-update（幂等）：快照推送写入镜像缓存，供同一会话的多个入口共享。
 *  模块加载时自动挂接；测试环境先装 window mock 再手动调用。 */
export function initSessionsMirror(): void {
  if (sessionUpdateSubscription || typeof window === 'undefined' || !window.tiAgent) return;
  sessionUpdateSubscription = window.tiAgent.session.onSessionUpdate((sessionId, chat) => {
    const previous = useSessions.getState().chats[sessionId];
    useSessions.getState().putChat(sessionId, chat);
    if (previous?.messages.length !== chat.messages.length) scheduleListRefresh(chat.projectId);
    // 一轮结束：这一轮产出的文件刚登记进资料，这时刷一次资料树，随聊生成的文件才会出现在「资料」。
    if (previous?.running && !chat.running) refreshWorkspaceTree();
  });
  // 流式增量只改末条 assistant 消息：历史消息保持对象身份，memo 化的消息组件
  // 不重渲（全量推送会让整线程每帧重新解析一次 markdown）。
  window.tiAgent.session.onStream((event) => {
    const current = useSessions.getState().chats[event.sessionId];
    // 无缓存（会话未打开）或非运行态：丢弃增量，等待工具边界/终态的全量推送兜底。
    if (!current?.running) return;
    useSessions.getState().putChat(event.sessionId, applyStreamEvent(current, event));
  });
}

type ToolStep = NonNullable<ChatMessage['toolResults']>[number];

/**
 * 流式帧不带已结束工具步骤的 output（见 ChatStreamEvent 与 projectMessages 的 omitSettledToolOutputs）：
 * 替换末条消息时按步骤 id 从旧消息回填，界面不丢输出、也不每帧重传大段文本与图片 base64。
 */
export function keepToolOutputs(previous: ChatMessage | undefined, next: ChatMessage): ChatMessage {
  const outputs = new Map<string, NonNullable<AgentToolOutput>>();
  for (const step of previous?.toolResults ?? [])
    if (step.output) outputs.set(step.id, step.output);
  if (!outputs.size) return next;
  const fill = (step: ToolStep): ToolStep => {
    const old = outputs.get(step.id);
    if (!old) return step;
    if (step.finishedAt !== undefined && !step.output) return { ...step, output: old };
    if (step.output && !step.output.image && old.image)
      return { ...step, output: { ...step.output, image: old.image } };
    return step;
  };
  return {
    ...next,
    ...(next.toolResults && { toolResults: next.toolResults.map(fill) }),
    ...(next.parts && {
      parts: next.parts.map((part) =>
        part.type === 'tools' ? { ...part, results: part.results.map(fill) } : part,
      ),
    }),
  };
}

/**
 * 把一条流式事件合进会话快照：关掉流式输出时只更新外壳（activeTool/contextUsage），正文等终态快照。
 * growth 对不上基线（漏帧或渲染端换过消息）时保持旧消息不动，主进程约 1 秒内会补发整包。
 */
export function applyStreamEvent(current: WorkspaceChat, event: ChatStreamEvent): WorkspaceChat {
  const { activeTool, contextUsage } = event;
  const last = current.messages.at(-1);
  let messages = current.messages;
  if (useChatPreferences.getState().streamOutput) {
    if (event.kind === 'growth') {
      const next =
        last?.role === 'assistant' &&
        last.finishedAt === undefined &&
        last.startedAt === event.growth.startedAt
          ? applyStreamGrowth(last, event.growth)
          : null;
      if (next) messages = [...current.messages.slice(0, -1), next];
    } else if (
      last?.role === 'assistant' &&
      last.finishedAt === undefined &&
      last.startedAt === event.message.startedAt
    ) {
      messages = [...current.messages.slice(0, -1), keepToolOutputs(last, event.message)];
    } else {
      messages = [...current.messages, event.message];
    }
  }
  return { ...current, messages, activeTool, contextUsage };
}

/** 把文本增量合到末条回复上；基线长度或时间戳对不上返回 null（调用方等整包重同步）。 */
export function applyStreamGrowth(
  message: ChatMessage,
  growth: ChatStreamGrowth,
): ChatMessage | null {
  if (
    message.role !== 'assistant' ||
    message.startedAt !== growth.startedAt ||
    message.finishedAt !== undefined ||
    message.content.length !== growth.content.from
  )
    return null;
  const parts = message.parts ?? [];
  const patches = new Map(growth.patches.map((patch) => [patch.index, patch]));
  for (const patch of growth.patches) {
    const part = parts[patch.index];
    if (!part || part.type === 'tools' || part.text.length !== patch.from) return null;
  }
  const nextParts = patches.size
    ? parts.map((part, index) => {
        const patch = patches.get(index);
        if (!patch || part.type === 'tools') return part;
        return { ...part, text: part.text + patch.append };
      })
    : message.parts;
  return {
    ...message,
    content: message.content + growth.content.append,
    ...(nextParts !== undefined ? { parts: nextParts } : {}),
  };
}

initSessionsMirror();

/** 所有入口共用归档/置顶/重命名后的镜像刷新，归档仅关闭标签，不停止运行或删除消息。 */
export async function updateSession(
  sessionId: string,
  patch: { archived?: boolean; pinned?: boolean; title?: string },
): Promise<void> {
  if (!window.tiAgent) throw new Error('会话管理仅在桌面端可用');
  await window.tiAgent.session.update(sessionId, patch);
  if (patch.archived) closeSessionTabs([sessionId]);
  await refreshSessionLists();
}

export function closeSessionTabs(ids: string[]): void {
  const idsToClose = new Set(ids.map((id) => `chat:${id}`));
  for (const group of walkGroups(useWorkbenchLayout.getState().root))
    for (const tab of group.tabs)
      if (idsToClose.has(tab)) useWorkbenchLayout.getState().closeTab(tab, group.id);
}

export async function refreshSessionLists(): Promise<void> {
  await Promise.all(
    Object.keys(useSessions.getState().lists).map((key) =>
      useSessions.getState().refresh(key === 'general' ? null : key),
    ),
  );
}
