/**
 * 上下文瘦身：每次 LLM 调用前，把「读一次就过时」的旧工具结果换成一行占位。
 *
 * 为什么：成本大头是历史（几十次 read / grep / 测试输出），不是系统提示词；这些结果模型早就
 * 用过了，需要时能重新拿到（search_output 从本机索引找回，或重跑工具）。
 * 走 Pi 的 `context` 钩子：厂商无关，会话记录本身不动（界面与召回看到的仍是全文）。
 *
 * 为什么要「粘性」推进：提示词缓存按前缀逐字节匹配（2.62.0），每轮都改中间的消息会把缓存
 * 打穿 —— 缓存读只要原价一成，未命中要全额加重写。所以只在未裁的尾巴超过阈值时推进一次，
 * 裁过的永远裁、占位文本固定，两次推进之间前缀逐字节不变。
 * shortcut: 只裁可重新获得的只读工具结果。bash 与 MCP 的副作用从结果里看不出来，所以 MCP
 *           一律保留、bash 保留并在占位里提醒重跑前先确认无副作用。
 *
 * 裁掉的原文进本机索引（`output-index.ts`）：占位只是「原文在哪儿」的提示，
 * 真要拿回来得有个查得到的地方 —— 让模型重跑既可能有副作用，也可能拿不到同样的结果。
 */
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { indexOutput } from './output-index';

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
/** 压缩后给出的摘录上限（字符）：再多就不省上下文了。 */
const EXCERPT_CHARS = 600;
/** 同一行出现这么多次才算重复（构建日志里同一行能刷几百次）。 */
const REPEAT_THRESHOLD = 3;

function contentChars(content: readonly { type: string; text?: string; data?: string }[]): number {
  let total = 0;
  for (const part of content)
    total += part.type === 'text' ? (part.text?.length ?? 0) : (part.data?.length ?? 0);
  return total;
}

/** 工具结果的正文：文本块拼起来（图片只记个数，截图存进索引也没意义）。 */
function textOf(content: readonly { type: string; text?: string; data?: string }[]): string {
  const parts: string[] = [];
  let images = 0;
  for (const part of content) {
    if (part.type === 'text' && part.text) parts.push(part.text);
    else images += 1;
  }
  if (images) parts.push(`（另有 ${images} 张图片）`);
  return parts.join('\n');
}

/**
 * 压缩一段工具输出：重复行折叠，头尾与错误行留着。
 *
 * 只处理日志/JSON 这类有重复的输出 —— 散文压不动，硬压只会把话说坏。
 * 压不出来（收益不到一半、或摘录还是太长）就返回空串，让调用方退回占位符。
 */
export function compressToolOutput(text: string): string {
  const lines = text.split('\n');
  if (lines.length < 20) return '';
  const counts = new Map<string, number>();
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length < 4) continue;
    counts.set(trimmed, (counts.get(trimmed) ?? 0) + 1);
  }
  const repeated = [...counts.values()].some((count) => count >= REPEAT_THRESHOLD);
  if (!repeated) return '';
  // 关键行：错误与失败行一条都不能丢 —— 模型要看的往往就是它们。
  const important = lines.filter((line) =>
    /error|fatal|exception|failed|失败|错误|异常/i.test(line),
  );
  const kept = new Set<string>();
  const parts: string[] = [];
  const push = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed || kept.has(trimmed)) return;
    kept.add(trimmed);
    const count = counts.get(trimmed) ?? 1;
    parts.push(count >= REPEAT_THRESHOLD ? `${line}（重复 ${count} 次）` : line);
  };
  for (const line of lines.slice(0, 6)) push(line);
  parts.push('…');
  for (const line of important.slice(0, 12)) push(line);
  parts.push('…');
  for (const line of lines.slice(-6)) push(line);
  const excerpt = parts.join('\n');
  if (excerpt.length > EXCERPT_CHARS) return '';
  if (excerpt.length > text.length * 0.5) return '';
  return excerpt;
}

/**
 * 裁剪后给模型看的内容。
 *
 * 文本只取决于工具名、原长度与「有没有存进索引」—— 同一批消息每次算出来都一样，
 * 缓存前缀才稳定。索引存不进去时不说「存了」，改口说从会话记录里找。
 */
function replacement(toolName: string, chars: number, stored: boolean, excerpt: string): string {
  const hint = stored
    ? '原文已存本机索引，用 search_output 按关键字找回来'
    : '用 recall_history 从完整会话记录里找回';
  const rerun = toolName === 'bash' ? '，或确认没有副作用后重新执行' : '';
  const head = `[上下文瘦身] 已省略 ${toolName} 的输出（原 ${chars} 字符）`;
  if (!excerpt) return `${head}；${hint}${rerun}。`;
  return `${excerpt}\n${head}；${hint}${rerun}。`;
}

type ContextHandler = (event: {
  type: 'context';
  messages: AgentMessage[];
}) => { messages?: AgentMessage[] } | undefined;

export function contextPruneExtension(options: { project: string; session: string }) {
  // 每个会话一份：裁到哪里（消息下标）。压缩后历史变短就重置。
  let prunedUpTo = 0;
  // 已入索引的结果：上下文钩子每轮都跑一遍，同一条结果不能重复入库。
  const indexed = new Map<string, boolean>();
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
          const original = textOf(message.content);
          const callId = message.toolCallId ?? '';
          if (callId && !indexed.has(callId)) {
            indexed.set(
              callId,
              indexOutput({
                project: options.project,
                session: options.session,
                tool: message.toolName,
                text: original,
              }),
            );
          }
          changed = true;
          return {
            ...message,
            content: [
              {
                type: 'text' as const,
                text: replacement(
                  message.toolName,
                  chars,
                  callId ? (indexed.get(callId) ?? false) : false,
                  compressToolOutput(original),
                ),
              },
            ],
          };
        });
        return changed ? { messages: next } : undefined;
      };
      api.on('context', handler);
    },
  };
}
