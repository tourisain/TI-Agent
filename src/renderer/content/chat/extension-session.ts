// 一个会话里 Pi 扩展的界面状态（状态栏、文本小部件、工作提示）与 `/` 候选：主进程推全量，
// 这里只做订阅与按会话过滤。会话没开 Pi Packages 时两者都为空。
import { useEffect, useState } from 'react';
import type { ChatSlashCommand, ExtensionSessionState } from '../../../shared/api';

const emptyState = (sessionId: string): ExtensionSessionState => ({
  sessionId,
  statuses: [],
  widgets: [],
  workingMessage: null,
});

export function useExtensionSessionState(sessionId: string | null): ExtensionSessionState | null {
  const [state, setState] = useState<ExtensionSessionState | null>(null);
  useEffect(() => {
    const api = window.tiAgent?.packages;
    if (!api || !sessionId) {
      setState(null);
      return;
    }
    let alive = true;
    setState(emptyState(sessionId));
    const unsubscribe = api.onSessionState((next) => {
      if (next.sessionId === sessionId) setState(next);
    });
    void api.sessionState(sessionId).then((next) => alive && setState(next));
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [sessionId]);
  return state;
}

/**
 * 扩展命令要等会话实例建好、扩展加载完才知道，所以每次都问会重复付那份等待。
 * 按会话缓存 30 秒：既省掉反复打开 `/` 的等待，又能让新装的扩展在下次打开时出现。
 */
const COMMAND_CACHE_MS = 30_000;
const commandCache = new Map<string, { at: number; commands: ChatSlashCommand[] }>();
// 连按 `/` 或会话切换会打出并发请求，这里合成一次，避免旧请求晚到把结果叠起来。
const commandInflight = new Map<string, Promise<ChatSlashCommand[]>>();

export async function loadSessionCommands(sessionId: string | null): Promise<ChatSlashCommand[]> {
  if (!sessionId || !window.tiAgent?.chat.listSessionCommands) return [];
  const cached = commandCache.get(sessionId);
  if (cached && Date.now() - cached.at < COMMAND_CACHE_MS) return cached.commands;
  const running = commandInflight.get(sessionId);
  if (running) return running;
  const request = window.tiAgent.chat
    .listSessionCommands(sessionId)
    .then((commands) => {
      // 空列表不缓存：通常意味着扩展还没加载完，下次打开得重新问。
      if (commands.length > 0) commandCache.set(sessionId, { at: Date.now(), commands });
      return commands;
    })
    .catch(() => [] as ChatSlashCommand[])
    .finally(() => commandInflight.delete(sessionId));
  commandInflight.set(sessionId, request);
  return request;
}
