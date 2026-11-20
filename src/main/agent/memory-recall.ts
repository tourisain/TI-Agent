/**
 * 会话记忆召回：压缩把老历史移出上下文之后，模型仍能把它们找回来。
 *
 * 记忆就是 Pi 的会话记录本身（JSONL，追加写；压缩不改写历史，只在记录里加一条
 * 压缩条目），所以不另存一份 —— 读一遍就能搜，省一套存储与同步，也不会出现
 * 「档案与记录对不上」。
 *
 * 检索是纯本机的 BM25 关键词打分：不引依赖、不联网、会话内容不出设备。
 *
 * 为什么需要它：没有任何模型支持单次发 6M token（Anthropic 1M 已是上限，
 * Gemini 1M+ 同量级）。所以「6M/12M 上下文」的真实形态不是一次塞进去，而是
 * 工作集仍按模型窗口走、更早的历史完整留在记录里，模型按需召回 ——
 * 与 Anthropic 的服务端压缩、Letta/MemGPT 的虚拟上下文同一思路。
 */
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { getDatabase } from '../database';
import { getContextBudget } from '../settings/prefs';
import { planContextWindow } from './context-budget';
import type { ContextBudgetTier } from '../../shared/settings';

export interface TranscriptMessage {
  id: string;
  role: string;
  timestamp: string;
  text: string;
  /** token 估算（字符数 / 4，与内核的启发式一致）。 */
  tokens: number;
}

/** 单次召回返回给模型的文本上限（token）：够用又不至于把工作集吃掉。 */
const RECALL_TOKEN_BUDGET = 8000;
/**
 * 单条消息正文留多少字符。
 *
 * 一条超长日志不必整段塞回上下文，但截得太狠会「找到了却在正文里看不到」——
 * 2000 字符只够两三千字，报错原文与关键结论经常正好被砍在后面。
 */
const MESSAGE_TEXT_LIMIT = 12000;
/**
 * 索引时一次读多少字节。
 *
 * 分段读而不是整份读进来：12M 档位的会话记录能有几十 MB，整份读会同时占着
 * 原始字符串和解析后的数组。
 */
const SEGMENT_BYTES = 1024 * 1024;

/** token 估算：字符数 / 4（内核 estimateTokens 的同一口径）。 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * 词元：英文数字按词，中文按二元组。
 *
 * 中文不用词典切词 —— 二元组（「上下」「下文」）已经能把「上下文」这类词对上，
 * 且不需要维护词表。单个汉字单独成词时按单字收。
 */
export function terms(text: string): string[] {
  const lower = text.toLowerCase();
  const out: string[] = lower.match(/[a-z0-9_]+/g) ?? [];
  for (const run of lower.match(/[一-鿿]+/g) ?? []) {
    if (run.length === 1) out.push(run);
    else for (let index = 0; index < run.length - 1; index++) out.push(run.slice(index, index + 2));
  }
  return out;
}

function termCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const term of terms(text)) counts.set(term, (counts.get(term) ?? 0) + 1);
  return counts;
}

/** 会话的 Pi 记录文件路径（sessions.file 列）：会话还没落盘时为空。 */
export function transcriptPath(sessionId: string): string | undefined {
  const row = getDatabase().prepare('SELECT file FROM sessions WHERE id=?').get(sessionId) as
    { file: string | null } | undefined;
  const file = row?.file;
  return file && existsSync(file) ? file : undefined;
}

/** 消息正文：content 可能是字符串，也可能是文本块数组。 */
function messageText(message: unknown): string {
  if (!message || typeof message !== 'object') return '';
  const record = message as Record<string, unknown>;
  const content = record.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    const item = block as Record<string, unknown>;
    if (typeof item.text === 'string') parts.push(item.text);
  }
  return parts.join('\n');
}

/**
 * 逐行读记录：整份都过。
 *
 * 之前只读尾部 16 MB，16 MB 之前的历史压根没进过索引，模型怎么搜都搜不到。
 * 现在从头到尾分段扫，原始字符串不整份留在内存里。
 */
function* recordLines(file: string): Generator<string> {
  let handle: number | undefined;
  try {
    handle = openSync(file, 'r');
    const size = statSync(file).size;
    const buffer = Buffer.alloc(SEGMENT_BYTES);
    let rest = Buffer.alloc(0);
    let position = 0;
    while (position < size) {
      const read = readSync(handle, buffer, 0, SEGMENT_BYTES, position);
      if (!read) break;
      position += read;
      const chunk = rest.length
        ? Buffer.concat([rest, buffer.subarray(0, read)])
        : buffer.subarray(0, read);
      let start = 0;
      let cut = chunk.indexOf(0x0a, start);
      while (cut >= 0) {
        yield chunk.toString('utf8', start, cut);
        start = cut + 1;
        cut = chunk.indexOf(0x0a, start);
      }
      // 半行跨过分段边界：留到下一段再拼（按字节留，多字节字符才不会被劈开）。
      rest = Buffer.from(chunk.subarray(start));
    }
    if (rest.length) yield rest.toString('utf8');
  } catch {
    return;
  } finally {
    if (handle !== undefined) closeSync(handle);
  }
}

/**
 * 读会话记录里的对话消息（用户 / 助手 / 工具结果）。
 *
 * 坏行跳过：记录是追加写的，断电会留下半截，缺一条不该让整段历史读不出来。
 */
export function readTranscript(file: string): TranscriptMessage[] {
  const messages: TranscriptMessage[] = [];
  for (const line of recordLines(file)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let entry: unknown;
    try {
      entry = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    if (record.type !== 'message') continue;
    const message = record.message;
    const role = (message as { role?: unknown } | undefined)?.role;
    if (role !== 'user' && role !== 'assistant' && role !== 'toolResult') continue;
    const text = messageText(message);
    if (!text.trim()) continue;
    messages.push({
      id: typeof record.id === 'string' ? record.id : '',
      role,
      timestamp: typeof record.timestamp === 'string' ? record.timestamp : '',
      text: text.slice(0, MESSAGE_TEXT_LIMIT),
      // token 算整条：记忆预算按真实长度裁，不能因为截了正文就少算。
      tokens: estimateTokens(text),
    });
  }
  return messages;
}

export interface RecallHit {
  message: TranscriptMessage;
  score: number;
}

/**
 * BM25 关键词检索（简化版）：按相关度返回最靠前的若干条。
 *
 * 只在本机打分，不联网、不把会话内容发出去。
 */
export function searchTranscript(
  messages: TranscriptMessage[],
  query: string,
  limit = 8,
): RecallHit[] {
  const queryTerms = [...new Set(terms(query))];
  if (!queryTerms.length || !messages.length) return [];
  const docs = messages.map((message) => ({ message, tf: termCounts(message.text) }));
  const total = docs.length;
  const avgLength = docs.reduce((sum, doc) => sum + doc.message.tokens, 0) / Math.max(1, total);
  const df = new Map<string, number>();
  for (const doc of docs)
    for (const term of new Set(doc.tf.keys())) df.set(term, (df.get(term) ?? 0) + 1);
  const k1 = 1.2;
  const b = 0.75;
  const scored: RecallHit[] = [];
  for (const doc of docs) {
    let score = 0;
    for (const term of queryTerms) {
      const frequency = doc.tf.get(term) ?? 0;
      if (!frequency) continue;
      const count = df.get(term) ?? 0;
      const idf = Math.log(1 + (total - count + 0.5) / (count + 0.5));
      const length = doc.message.tokens || 1;
      score +=
        idf * ((frequency * (k1 + 1)) / (frequency + k1 * (1 - b + (b * length) / avgLength)));
    }
    if (score > 0) scored.push({ message: doc.message, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

/**
 * 只在最近的一段历史里搜：超出记忆预算的最老记录不再可召回。
 *
 * 预算来自「上下文预算」档位（256K…12M）；跟随模型时不设限（记录一直可召回）。
 */
export function withinMemoryBudget(
  messages: TranscriptMessage[],
  budgetTokens: number,
): TranscriptMessage[] {
  if (!Number.isFinite(budgetTokens)) return messages;
  let total = 0;
  const kept: TranscriptMessage[] = [];
  for (let index = messages.length - 1; index >= 0; index--) {
    total += messages[index]!.tokens;
    if (total > budgetTokens) break;
    kept.unshift(messages[index]!);
  }
  return kept;
}

/** 把召回结果整理成给模型看的正文。 */
export function formatRecall(hits: RecallHit[]): string {
  if (!hits.length) return '';
  const parts: string[] = [];
  let used = 0;
  for (const hit of hits) {
    // 正文在读取时已经截到 MESSAGE_TEXT_LIMIT，这里直接用。
    const body = hit.message.text;
    const tokens = estimateTokens(body);
    if (used + tokens > RECALL_TOKEN_BUDGET) break;
    used += tokens;
    const role =
      hit.message.role === 'user' ? '用户' : hit.message.role === 'assistant' ? '助手' : '工具';
    const when = hit.message.timestamp
      ? ` ${hit.message.timestamp.slice(0, 16).replace('T', ' ')}`
      : '';
    parts.push(`[${role}${when}]\n${body}`);
  }
  return parts.join('\n\n---\n\n');
}

/** 当前记忆预算档位；读不到就按「跟随模型」（不限）。 */
function budgetTier(): ContextBudgetTier {
  try {
    return getContextBudget();
  } catch {
    return '256k';
  }
}

/**
 * 召回工具：模型按关键词把更早的对话找回来。
 *
 * 默认就挂上：压缩是内核一直在做的事，被压掉的历史只有靠它找回来。
 * 远端会话不挂 —— 记录在本机，远端模型拿不到本机路径。
 */
export function createRecallTool(sessionId: string | null): ToolDefinition | null {
  if (!sessionId) return null;
  return {
    name: 'recall_history',
    label: 'recall_history',
    description:
      '从本会话更早的历史里按关键词找片段：压缩过的内容仍在完整会话记录里，可以找回来。' +
      '需要早先的结论、文件名、报错原文时用它，不要凭印象编。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', maxLength: 200, description: '要找的关键词或短语' },
      },
      required: ['query'],
      additionalProperties: false,
    } as unknown as ToolDefinition['parameters'],
    execute: async (_id, params: { query: string }) => {
      const file = transcriptPath(sessionId);
      if (!file)
        return {
          content: [{ type: 'text' as const, text: '这个会话还没有可检索的历史记录。' }],
          details: undefined,
        };
      const all = readTranscript(file);
      // 只在记忆预算之内找：超出预算的最老记录不再可召回。
      const budget = planContextWindow({ tier: budgetTier() }).memory;
      const messages = withinMemoryBudget(all, budget);
      const hits = searchTranscript(messages, params.query, 8);
      const dropped = all.length - messages.length;
      const tail = dropped > 0 ? `\n（更早的 ${dropped} 条记录已超出记忆预算，不再可召回。）` : '';
      if (!hits.length)
        return {
          content: [
            {
              type: 'text' as const,
              text: `历史里没有与「${params.query}」相关的内容。换用当时真实出现过的词再搜一次。${tail}`,
            },
          ],
          details: undefined,
        };
      return {
        content: [
          {
            type: 'text' as const,
            text: `历史里找到 ${hits.length} 条与「${params.query}」相关的内容：\n\n${formatRecall(hits)}${tail}`,
          },
        ],
        details: undefined,
      };
    },
  };
}
