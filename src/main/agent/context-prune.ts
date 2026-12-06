/**
 * 上下文瘦身：每次 LLM 调用前，把「读一次就过时」的旧工具结果换成一行占位。
 *
 * 为什么：成本大头是历史（几十次 read / grep / 测试输出），不是系统提示词；这些结果模型早就
 * 用过了，需要时能重新拿到（重跑工具，或用 recall_history 从完整会话记录里找回来）。
 * 走 Pi 的 `context` 钩子：厂商无关，会话记录本身不动（界面与召回看到的仍是全文）。
 *
 * 为什么要「粘性」推进：提示词缓存按前缀逐字节匹配（2.62.0），每轮都改中间的消息会把缓存
 * 打穿 —— 缓存读只要原价一成，未命中要全额加重写。所以只在未裁的尾巴超过阈值时推进一次，
 * 裁过的永远裁、占位文本固定，两次推进之间前缀逐字节不变。
 * shortcut: 只裁可重新获得的只读工具结果。bash 与 MCP 的副作用从结果里看不出来，所以 MCP
 *           一律保留、bash 保留并在占位里提醒重跑前先确认无副作用。
 */
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

/** 可重新获得的工具：重跑没有副作用（或副作用可由模型自己判断）。 */
const RE_OBTAINABLE = new Set([
  'read',
  'grep',
  'find',
  'ls',
  'search_code',
  'web_fetch',
  'web_search',
  'recall_history',
  'screen_capture',
  'bash',
]);

/** 小结果不值得占位。 */
const MIN_PRUNE_CHARS = 400;
/** 未裁尾巴里的工具结果超过这么多字符就推进一次。 */
const PRUNE_TAIL_CHARS = 48_000;
/** 推进时保留最近这么多条消息原样。 */
const KEEP_MESSAGES = 12;

function contentChars(content: readonly { type: string; text?: string; data?: string }[]): number {
  let total = 0;
  for (const part of content)
    total += part.type === 'text' ? (part.text?.length ?? 0) : (part.data?.length ?? 0);
  return total;
}

/** 占位文本只取决于工具名与原长度 —— 同一批消息每次算出来都一样，缓存前缀才稳定。 */
function placeholder(toolName: string, chars: number): string {
  const rerun = toolName === 'bash' ? '，或确认没有副作用后重新执行' : '';
  return `[上下文瘦身] 已省略 ${toolName} 的输出（原 ${chars} 字符）；需要时用 recall_history 从完整会话记录里找回${rerun}。`;
}

type ContextHandler = (event: {
  type: 'context';
  messages: AgentMessage[];
}) => { messages?: AgentMessage[] } | undefined;

export function contextPruneExtension() {
  // 每个会话一份：裁到哪里（消息下标）。压缩后历史变短就重置。
  let prunedUpTo = 0;
  return {
    name: 'ti-agent-context-prune',
    factory: (api: ExtensionAPI) => {
      const handler: ContextHandler = (event) => {
        const messages = event.messages;
        if (messages.length <= prunedUpTo) prunedUpTo = 0;
        let tail = 0;
        for (let index = prunedUpTo; index < messages.length; index += 1) {
          const message = messages[index];
          if (message?.role === 'toolResult') tail += contentChars(message.content);
        }
        if (tail > PRUNE_TAIL_CHARS && messages.length > KEEP_MESSAGES)
          prunedUpTo = messages.length - KEEP_MESSAGES;
        if (prunedUpTo <= 0) return undefined;
        let changed = false;
        const next = messages.map((message, index) => {
          if (index >= prunedUpTo || message.role !== 'toolResult') return message;
          if (!RE_OBTAINABLE.has(message.toolName)) return message;
          const chars = contentChars(message.content);
          if (chars <= MIN_PRUNE_CHARS) return message;
          changed = true;
          return {
            ...message,
            content: [{ type: 'text' as const, text: placeholder(message.toolName, chars) }],
          };
        });
        return changed ? { messages: next } : undefined;
      };
      api.on('context', handler);
    },
  };
}
