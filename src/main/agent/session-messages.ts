/**
 * Pi 消息 → 界面消息（WorkspaceChat）的投影，以及流式推送要用到的几条纯函数。
 *
 * 从 session.ts 搬出来的：这些函数不碰会话状态（steps 由调用方传进来），
 * 只做「Pi 的消息联合 → 界面的 ChatMessage」。放在这里，会话文件只管生命周期与轮次。
 */
import { basename } from 'node:path';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AssistantMessage, ImageContent, TextContent } from '@earendil-works/pi-ai';
import type { AgentToolResult, ChatMessage, ChatStreamGrowth } from '../../shared/api';

export const textOf = (content: string | (TextContent | ImageContent)[]) =>
  typeof content === 'string'
    ? content
    : content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');

/** TI Agent 在用户消息前附加的 <ti-agent-meta> 块（引用、附件、turnId）不进展示。 */
export const META_PREFIX = '<ti-agent-meta>';
export const META_SUFFIX = '</ti-agent-meta>\n';

export function splitMeta(text: string): { meta: Partial<ChatMessage>; text: string } {
  if (!text.startsWith(META_PREFIX)) return { meta: {}, text };
  const end = text.indexOf(META_SUFFIX);
  if (end < 0) return { meta: {}, text };
  try {
    const meta = JSON.parse(text.slice(META_PREFIX.length, end)) as Partial<ChatMessage> & {
      body?: string;
    };
    return { meta, text: meta.body ?? '' };
  } catch {
    return { meta: {}, text };
  }
}

export function toolOutput(result: {
  content?: (TextContent | ImageContent)[];
  details?: unknown;
}) {
  const image = (result.content ?? []).find((block) => block.type === 'image');
  return {
    text: textOf(result.content ?? []),
    ...(image ? { image: { mimeType: image.mimeType, data: image.data } } : {}),
    ...(result.details !== undefined ? { details: result.details } : {}),
  };
}

/** running：会话正在执行时末条回复不写 finishedAt（renderer 据此合并流式增量）。
 *  omitSettledToolOutputs：流式帧只带还会变的内容 —— 不复制已结束工具步骤的 output（大段文本与图片），
 *  渲染端按步骤 id 从上一份消息回填（见 renderer sessions/store.ts）；运行中步骤取快照，
 *  便于主进程拿上一帧比较增量。 */
export function projectMessages(
  messages: AgentMessage[],
  pending?: Map<string, AgentToolResult>,
  running = false,
  tailOnly = false,
  omitSettledToolOutputs = false,
): ChatMessage[] {
  const settle = (step: AgentToolResult): AgentToolResult => {
    if (!omitSettledToolOutputs) return step;
    if (step.finishedAt !== undefined) {
      if (step.output === undefined) return step;
      const { output: _output, ...rest } = step;
      return rest;
    }
    // 运行中的步骤在 liveSteps 里会被后续事件原地改写；流式投影必须是快照，
    // 否则上一帧基线跟着变，主进程就比不出工具输出变了。
    return step.output ? { ...step, output: { ...step.output } } : { ...step };
  };
  const out: ChatMessage[] = [];
  let reply: ChatMessage | null = null;
  let lastUserAt = 0;
  let lastTurnId: string | undefined;
  const results = new Map<string, AgentToolResult>();
  // tailOnly：只投影最后一轮（流式推送用）。长会话里每 100ms 把全部历史重新展开一遍
  // 是纯浪费 —— 前面的轮次内容不会被这一帧用到，起点取最后一条用户消息即可。
  let start = 0;
  if (tailOnly)
    for (let index = messages.length - 1; index >= 0; index -= 1)
      if (messages[index]!.role === 'user') {
        start = index;
        break;
      }
  for (let index = start; index < messages.length; index += 1) {
    const message = messages[index]!;
    if (message.role === 'user') {
      lastUserAt = message.timestamp;
      const { meta, text } = splitMeta(textOf(message.content));
      lastTurnId = meta.turnId;
      out.push({ role: 'user', content: text, ...meta });
      reply = null;
    } else if (message.role === 'assistant') {
      if (!reply) {
        // 一轮回复以用户消息的时间戳为 startedAt：占位、流式与落定的快照是同一条消息。
        reply = {
          role: 'assistant',
          content: '',
          parts: [],
          toolResults: [],
          startedAt: lastUserAt || message.timestamp,
          ...(lastTurnId ? { turnId: lastTurnId } : {}),
        };
        out.push(reply);
      }
      for (const block of message.content) {
        if (block.type === 'thinking' && block.thinking.trim())
          reply.parts!.push({ type: 'reasoning', text: block.thinking });
        else if (block.type === 'text' && block.text)
          reply.parts!.push({ type: 'text', text: block.text });
        else if (block.type === 'toolCall') {
          const step = settle(
            pending?.get(block.id) ?? {
              id: block.id,
              name: block.name,
              input: block.arguments,
            },
          );
          results.set(block.id, step);
          const last = reply.parts!.at(-1);
          if (last?.type === 'tools') last.results.push(step);
          else reply.parts!.push({ type: 'tools', results: [step] });
          reply.toolResults!.push(step);
        }
      }
      reply.content = reply
        .parts!.flatMap((part) => (part.type === 'text' ? [part.text] : []))
        .join('\n\n');
      if (message.stopReason === 'aborted') reply.stopped = true;
      if (message.stopReason === 'error') {
        reply.interrupted = true;
        const notice = `本次执行中断：${message.errorMessage ?? '未知错误'}`;
        reply.parts!.push({ type: 'text', text: notice });
        reply.content = reply.content ? `${reply.content}\n\n${notice}` : notice;
      }
      reply.finishedAt = message.timestamp + (message.durationMs ?? 0);
    } else if (message.role === 'toolResult') {
      const step = results.get(message.toolCallId);
      if (step) {
        // 流式帧不复制工具输出：已结束步骤的 output 由渲染端从上一份消息回填。
        if (!omitSettledToolOutputs)
          step.output = { ...toolOutput(message), ...(message.isError ? { isError: true } : {}) };
        step.finishedAt = message.timestamp;
      }
    } else if (message.role === 'custom') {
      // 扩展的可见消息自成一条，不并进前后的模型回复；display=false 的只给模型看。
      // appendEntry 写的扩展状态不是消息，根本不会出现在这里。
      if (message.display) {
        out.push({
          role: 'assistant',
          content: textOf(message.content),
          parts: [],
          extension: { customType: message.customType },
        });
        reply = null;
      }
    } else if (message.role === 'compactionSummary') {
      // 压缩点之前的历史仍在 JSONL；投影只保留摘要后的上下文，开头标注一条。
      out.push({
        role: 'assistant',
        content: '（较早的对话已压缩为摘要）',
        parts: [],
        compacted: true,
      });
      reply = null;
    }
  }
  const last = out.at(-1);
  if (running && last?.role === 'assistant') delete last.finishedAt;
  if (running && last?.role === 'user')
    out.push({
      role: 'assistant',
      content: '',
      parts: [],
      toolResults: [],
      startedAt: lastUserAt,
      ...(lastTurnId ? { turnId: lastTurnId } : {}),
    });
  return out;
}

/** 一轮里助手说的最后一段话（没有就空串）。 */
export function lastAssistantText(messages: AgentMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.role !== 'assistant') continue;
    // 消息联合里有自定义消息（看屏唤醒发的那种），它们没有 content。
    const content = (message as AssistantMessage).content;
    if (!Array.isArray(content)) continue;
    const text = content
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join('\n\n')
      .trim();
    if (text) return text;
  }
  return '';
}

/** 流式帧的节奏：短回复 33ms（每秒 30 帧，token 出现最跟手），中等 50ms，长回复 100ms 给 Markdown 重排留预算。 */
export const STREAM_FRAME_TURBO_MS = 33;
export const STREAM_FRAME_FAST_MS = 50;
export const STREAM_FRAME_SLOW_MS = 100;
export const STREAM_SHORT_CHARS = 3_000;
export const STREAM_LONG_CHARS = 12_000;

/** 按当前流式内容（正文 + 思考）的字符数选帧间隔。 */
export function streamFrameInterval(streaming: unknown): number {
  const blocks = (streaming as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(blocks)) return STREAM_FRAME_TURBO_MS;
  let chars = 0;
  for (const block of blocks) {
    const item = block as { type?: string; text?: unknown; thinking?: unknown };
    if (item.type === 'text' && typeof item.text === 'string') chars += item.text.length;
    else if (item.type === 'thinking' && typeof item.thinking === 'string')
      chars += item.thinking.length;
    if (chars > STREAM_LONG_CHARS) return STREAM_FRAME_SLOW_MS;
  }
  return chars > STREAM_SHORT_CHARS ? STREAM_FRAME_FAST_MS : STREAM_FRAME_TURBO_MS;
}

/** 同一个工具步骤在相邻两帧是否完全没变（流式增量只追加文本，工具一变就退回整包）。 */
function sameToolStep(left: AgentToolResult, right: AgentToolResult): boolean {
  return (
    left.id === right.id &&
    left.name === right.name &&
    left.startedAt === right.startedAt &&
    left.finishedAt === right.finishedAt &&
    left.input === right.input &&
    (left.output?.text ?? '') === (right.output?.text ?? '') &&
    Boolean(left.output?.isError) === Boolean(right.output?.isError) &&
    (left.output?.image?.data ?? '') === (right.output?.image?.data ?? '')
  );
}

/**
 * 相邻两帧流式消息能不能只发增量：只允许往已有的 text / reasoning 块后面追加，
 * 工具步骤与其它结构都不能变。返回 null 表示要发整包（结构变了或没有增量）。
 */
export function streamGrowth(previous: ChatMessage, next: ChatMessage): ChatStreamGrowth | null {
  const startedAt = previous.startedAt;
  if (
    previous.role !== 'assistant' ||
    next.role !== 'assistant' ||
    startedAt === undefined ||
    startedAt !== next.startedAt ||
    previous.finishedAt !== undefined ||
    next.finishedAt !== undefined ||
    Boolean(previous.stopped) !== Boolean(next.stopped) ||
    Boolean(previous.interrupted) !== Boolean(next.interrupted) ||
    previous.extension !== next.extension
  )
    return null;
  const before = previous.parts ?? [];
  const after = next.parts ?? [];
  if (before.length !== after.length) return null;
  const patches: ChatStreamGrowth['patches'] = [];
  for (let index = 0; index < after.length; index += 1) {
    const left = before[index]!;
    const right = after[index]!;
    if (left.type === 'tools' || right.type === 'tools') {
      if (
        left.type !== 'tools' ||
        right.type !== 'tools' ||
        left.results.length !== right.results.length
      )
        return null;
      for (let step = 0; step < left.results.length; step += 1)
        if (!sameToolStep(left.results[step]!, right.results[step]!)) return null;
      continue;
    }
    if (left.type !== right.type) return null;
    if (!right.text.startsWith(left.text)) return null;
    if (right.text.length > left.text.length)
      patches.push({ index, from: left.text.length, append: right.text.slice(left.text.length) });
  }
  if (!next.content.startsWith(previous.content)) return null;
  const append = next.content.slice(previous.content.length);
  if (!patches.length && !append) return null;
  return {
    startedAt,
    patches,
    content: { from: previous.content.length, append },
  };
}

/**
 * 「正在执行 X（N 秒）」里 X 具体在做什么：工具名 + 动的是哪个文件、多少字符。
 *
 * 只给文件名与字数，不给正文与命令 —— 这一行会出现在托盘、置顶条和系统通知里，
 * 命令里常带 token（`curl -H "Authorization: ..."`），不能抄进去。
 */
export function toolActivity(name: string, args: unknown): string {
  const record = args && typeof args === 'object' ? (args as Record<string, unknown>) : {};
  const text = (...keys: string[]): string => {
    for (const key of keys) {
      const value = record[key];
      if (typeof value === 'string' && value.trim()) return value;
    }
    return '';
  };
  const path = text('path', 'file_path', 'filePath', 'file');
  const file = path ? basename(path) : '';
  if (!file) return name;
  const chars = text('content', 'newText', 'new_string', 'text').length;
  if (!chars) return `${name} ${file}`;
  return `${name} ${file} · ${chars >= 1000 ? `${Math.round(chars / 100) / 10}k` : chars} 字符`;
}
