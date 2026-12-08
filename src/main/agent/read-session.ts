/**
 * 跨会话读取：让当前会话的 Agent 直接读别的会话（含分叉会话）的对话。
 *
 * 为什么要它：用户建了分叉、在里面问过一轮，回到原会话问「我刚才在分叉里问了什么」，
 * 模型原来只能拿 bash 去 grep pi/sessions/*.jsonl —— 每次都得现场写解析，脆弱又费轮次。
 * 会话正文以 JSONL 为准（数据库只存索引），所以这里直接读文件，只读不写。
 *
 * 分叉会话是「复制历史 + 新 id」的独立文件：判断同源只能逐条比 id/parentId，
 * 比不出「首条消息相同」这种弱信号。
 */
import { closeSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { piSessionsDir } from './pi';
import { transcriptPath } from './memory-recall';

/** 默认看最后多少条消息：分叉里的追问通常就在末尾。 */
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
/** 单条正文最多显示多少字。 */
const BODY_LIMIT = 400;
/** 整份返回的字符预算：默认参数下也要体积可控。 */
const TOTAL_BUDGET = 6000;
/** 单次最多读多少字节：12M 档位的会话能到几十 MB，整份同步读会把主进程卡住。 */
const MAX_READ_BYTES = 8 * 1024 * 1024;
/** 读会话头只需第一行：文件可能有几十 MB，不为拿 id 整份读进来。 */
const HEAD_BYTES = 8192;

export interface SessionFile {
  id: string;
  file: string;
  cwd: string;
  startedAt: string;
  mtimeMs: number;
}

export interface ReadableMessage {
  role: 'user' | 'assistant' | 'tool';
  timestamp: string;
  id: string;
  text: string;
}

export interface SessionContent {
  lines: number;
  messages: ReadableMessage[];
  /** 文件太大，只读了最后一段（行数与分化点都不完整）。 */
  partial?: boolean;
}

function firstLine(file: string): string {
  let handle: number | undefined;
  try {
    handle = openSync(file, 'r');
    const buffer = Buffer.alloc(HEAD_BYTES);
    const read = readSync(handle, buffer, 0, buffer.length, 0);
    return buffer.subarray(0, read).toString('utf8').split('\n')[0] ?? '';
  } catch {
    return '';
  } finally {
    if (handle !== undefined) closeSync(handle);
  }
}

/** 文件名里的会话 id（<时间戳>_<id>.jsonl）；头行坏掉时用它兜底。 */
export function idFromName(name: string): string {
  const match = /_([0-9a-z-]{36})\.jsonl$/i.exec(name);
  return match ? match[1]! : '';
}

/** 列出一个目录下的所有会话，按修改时间从新到旧。 */
export function listSessions(dir: string): SessionFile[] {
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith('.jsonl'));
  } catch {
    return [];
  }
  const sessions: SessionFile[] = [];
  for (const name of names) {
    const file = join(dir, name);
    let mtimeMs = 0;
    try {
      mtimeMs = statSync(file).mtimeMs;
    } catch {
      continue;
    }
    let head: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(firstLine(file)) as unknown;
      if (parsed && typeof parsed === 'object') head = parsed as Record<string, unknown>;
    } catch {
      // 头行坏掉：id 从文件名兜底，cwd 与起始时间留空。
    }
    const id = typeof head.id === 'string' ? head.id : idFromName(name);
    if (!id) continue;
    sessions.push({
      id,
      file,
      cwd: typeof head.cwd === 'string' ? head.cwd : '',
      startedAt: typeof head.timestamp === 'string' ? head.timestamp : '',
      mtimeMs,
    });
  }
  return sessions.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/** 用户消息前面挂的元数据块（turnId/body）会盖住正文：剥掉再看。 */
export function stripMeta(text: string): string {
  return text.replace(/^<ti-agent-meta>[\s\S]*?<\/ti-agent-meta>\s*/, '').trim();
}

/**
 * 正文：文本块拼起来；工具调用只留一行摘要；思考块不进（那是模型草稿，不是对话内容）。
 * content 也可能直接是字符串（老记录）。
 */
export function contentText(content: unknown): string {
  if (typeof content === 'string') return stripMeta(content);
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    const item = block as Record<string, unknown>;
    if (item.type === 'text' && typeof item.text === 'string') parts.push(stripMeta(item.text));
    else if (item.type === 'toolCall' && typeof item.name === 'string')
      parts.push('[工具 ' + item.name + ']');
  }
  return parts.join('\n').trim();
}

/**
 * 读一个会话文件。坏行（断电留下的半行）跳过而不是整体报错 —— 缺一条不该让整段读不出来。
 */
export function readSession(file: string): SessionContent {
  let text: string;
  let partial = false;
  try {
    const size = statSync(file).size;
    if (size > MAX_READ_BYTES) {
      // 只读尾部：模型要的是最后几轮，不为它把几十 MB 同步读进主线程。
      const handle = openSync(file, 'r');
      try {
        const buffer = Buffer.alloc(MAX_READ_BYTES);
        const read = readSync(handle, buffer, 0, MAX_READ_BYTES, size - MAX_READ_BYTES);
        text = buffer.subarray(0, read).toString('utf8');
      } finally {
        closeSync(handle);
      }
      // 起点几乎肯定落在半行上：把第一行丢掉再解析。
      const firstBreak = text.indexOf('\n');
      text = firstBreak === -1 ? text : text.slice(firstBreak + 1);
      partial = true;
    } else {
      text = readFileSync(file, 'utf8');
    }
  } catch {
    return { lines: 0, messages: [] };
  }
  const messages: ReadableMessage[] = [];
  let lines = 0;
  for (const raw of text.split('\n')) {
    if (!raw.trim()) continue;
    lines += 1;
    let entry: Record<string, unknown>;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object') continue;
      entry = parsed as Record<string, unknown>;
    } catch {
      continue;
    }
    if (entry.type !== 'message') continue;
    const body = entry.message as Record<string, unknown> | undefined;
    const role = body?.role;
    const mapped =
      role === 'user'
        ? 'user'
        : role === 'assistant'
          ? 'assistant'
          : role === 'toolResult'
            ? 'tool'
            : null;
    if (!mapped) continue;
    messages.push({
      role: mapped,
      timestamp: typeof entry.timestamp === 'string' ? entry.timestamp : '',
      id: typeof entry.id === 'string' ? entry.id : '',
      text: contentText(body?.content),
    });
  }
  return partial ? { lines, messages, partial } : { lines, messages };
}

/** Windows 路径大小写不敏感、分隔符要统一：不然同一个项目会被当成两个。 */
export function samePath(a: string, b: string): boolean {
  const normalize = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return normalize(a) === normalize(b);
}

export interface PickInput {
  id?: string;
  cwd?: string;
  latest?: boolean;
  selfId: string;
  selfCwd: string;
}

export type PickResult =
  { ok: true; session: SessionFile; crossProject: boolean } | { ok: false; error: string };

/**
 * 选会话：给了 id 按前缀找，否则按项目取最近修改且不是自己的那个。
 * 跨项目只认完整 id —— 前缀能撞上别的项目，不该让模型靠猜读别人的会话。
 */
export function pickSession(sessions: SessionFile[], input: PickInput): PickResult {
  const wanted = input.id?.trim() ?? '';
  if (wanted) {
    const needle = wanted.toLowerCase();
    const hits = sessions.filter((item) => item.id.toLowerCase().startsWith(needle));
    if (!hits.length) return { ok: false, error: '没有 id 以「' + wanted + '」开头的会话。' };
    if (hits.length > 1)
      return {
        ok: false,
        error:
          '「' +
          wanted +
          '」匹配到 ' +
          hits.length +
          ' 个会话，给更长的前缀或完整 id：\n' +
          hits
            .slice(0, 8)
            .map((item) => '  ' + item.id + ' · ' + item.cwd + ' · ' + item.startedAt)
            .join('\n'),
      };
    const session = hits[0]!;
    const sameProject = samePath(session.cwd, input.selfCwd);
    if (!sameProject && session.id.toLowerCase() !== needle)
      return {
        ok: false,
        error:
          '这个会话在另一个项目（' +
          (session.cwd || '未知') +
          '）。跨项目读取要给完整 id：' +
          session.id,
      };
    return { ok: true, session, crossProject: !sameProject };
  }
  const project = input.cwd?.trim() || input.selfCwd;
  const candidates = sessions.filter(
    (item) => samePath(item.cwd, project) && item.id !== input.selfId,
  );
  if (!candidates.length)
    return {
      ok: false,
      error: '项目 ' + project + ' 下没有别的会话（一共找到 ' + sessions.length + ' 个会话）。',
    };
  return { ok: true, session: candidates[0]!, crossProject: false };
}

/** 分化点：两边按顺序比消息 id，第一个不同的位置。 */
export interface Divergence {
  shared: number;
  at?: string;
}

export function divergencePoint(currentIds: string[], target: ReadableMessage[]): Divergence {
  const length = Math.min(currentIds.length, target.length);
  let shared = 0;
  while (shared < length && currentIds[shared] && currentIds[shared] === target[shared]!.id)
    shared += 1;
  return { shared, at: target[shared]?.timestamp };
}

/**
 * 两侧都读全了才给分化点。
 *
 * 任意一侧只读到尾部时，它的 id 序列是从中间开始的，逐条比对必然在第 0 条就对不上 ——
 * 那不是「从第 1 条就分开了」，是「不知道」。宁可不说，也不给一个会误导模型的结论。
 */
export function divergenceIfComplete(
  self: SessionContent | null,
  target: SessionContent,
): Divergence | null {
  if (!self || self.partial || target.partial) return null;
  return divergencePoint(
    self.messages.map((message) => message.id).filter(Boolean),
    target.messages,
  );
}

/** 本地时间 HH:MM。 */
function clock(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '--:--';
  const pad = (value: number) => String(value).padStart(2, '0');
  return pad(date.getHours()) + ':' + pad(date.getMinutes());
}

export interface FormatInput {
  session: SessionFile;
  content: SessionContent;
  divergence: Divergence | null;
  crossProject: boolean;
  selfCwd: string;
  limit: number;
  role: string;
  query?: string;
}

const ROLE_LABEL: Record<ReadableMessage['role'], string> = {
  user: '用户',
  assistant: '助手',
  tool: '工具',
};

/** 整理成给模型看的正文：头部说清是哪个会话、和当前会话在哪分化。 */
export function formatSession(input: FormatInput): string {
  const lines: string[] = [];
  const head = '会话 ' + input.session.id;
  const where = input.session.cwd ? ' · cwd ' + input.session.cwd : '';
  const when = input.session.startedAt ? ' · 起 ' + input.session.startedAt : '';
  lines.push(
    head +
      where +
      when +
      ' · ' +
      input.content.lines +
      ' 行 / ' +
      input.content.messages.length +
      ' 条消息',
  );
  if (input.content.partial)
    lines.push('（记录太大，只读了最后 8 MB：更早的消息没扫到，行数与分化点都不完整）');
  if (input.crossProject) lines.push('⚠ 跨项目会话（当前项目 ' + (input.selfCwd || '未知') + '）');
  if (input.divergence && input.divergence.shared > 0) {
    const at = input.divergence.at ? '，自 ' + input.divergence.at + ' 起分化' : '';
    lines.push('（前 ' + input.divergence.shared + ' 条与本会话相同' + at + '）');
  }
  const query = input.query?.trim().toLowerCase() ?? '';
  let shown = input.content.messages.filter((message) => {
    if (input.role !== 'all' && message.role !== input.role) return false;
    if (query && !message.text.toLowerCase().includes(query)) return false;
    return true;
  });
  if (query) lines.push('只列正文含「' + input.query!.trim() + '」的 ' + shown.length + ' 条');
  // 取最后 limit 条：分叉里的追问通常就在末尾。
  const tail = shown.slice(Math.max(0, shown.length - input.limit));
  let used = lines.join('\n').length;
  const rendered: string[] = [];
  for (const message of tail) {
    const body =
      message.text.length > BODY_LIMIT
        ? message.text.slice(0, BODY_LIMIT) + '…（截断）'
        : message.text;
    const line = '[' + clock(message.timestamp) + '] ' + ROLE_LABEL[message.role] + '：' + body;
    if (used + line.length > TOTAL_BUDGET) break;
    used += line.length + 1;
    rendered.push(line);
  }
  lines.push('');
  lines.push(...rendered);
  const hidden = shown.length - rendered.length;
  if (hidden > 0) lines.push('（还有 ' + hidden + ' 条未显示，可用 limit 调整）');
  return lines.join('\n');
}

function clampLimit(value: number | undefined): number {
  if (!Number.isFinite(value)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(value!)));
}

/**
 * 只读工具：读另一个会话的对话。不新增、不修改、不删除任何会话文件。
 * 远端会话不挂（记录在本机，远端模型拿不到本机路径）。
 */
export function createReadSessionTool(
  sessionId: string | null,
  cwd: string,
): ToolDefinition | null {
  if (!sessionId) return null;
  const text = (value: string) => ({
    content: [{ type: 'text' as const, text: value }],
    details: undefined,
  });
  return {
    name: 'read_session',
    label: 'read_session',
    description:
      '直接读另一个会话的对话内容（包括分叉会话）：用户问「我刚才在分叉里说了什么」「另一个会话里那轮结论」时用它，' +
      '不要用 bash 去翻 pi/sessions 里的 JSONL 文件。不给 id 就读当前项目下、除自己以外最近修改的那个会话。' +
      '只读，不改任何会话文件；跨项目读取必须给完整 id，结果里会标注。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '会话 id 或它的前缀（唯一匹配即可）' },
        cwd: { type: 'string', description: '按项目目录过滤，例如 D:/ceshi2' },
        latest: { type: 'boolean', description: '取该项目下最近修改的会话（默认行为）' },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: MAX_LIMIT,
          description: '最多返回多少条消息，默认 20',
        },
        role: {
          type: 'string',
          enum: ['user', 'assistant', 'tool', 'all'],
          description: '只看某一类消息，默认 all',
        },
        query: { type: 'string', description: '只返回正文含这个关键词的消息' },
      },
      additionalProperties: false,
    } as unknown as ToolDefinition['parameters'],
    execute: async (
      _id,
      params: {
        id?: string;
        cwd?: string;
        latest?: boolean;
        limit?: number;
        role?: string;
        query?: string;
      },
    ) => {
      const sessions = listSessions(piSessionsDir());
      const picked = pickSession(sessions, {
        id: params.id,
        cwd: params.cwd,
        latest: params.latest,
        selfId: sessionId,
        selfCwd: cwd,
      });
      if (!picked.ok) return text(picked.error);
      const content = readSession(picked.session.file);
      if (!content.messages.length) return text('会话 ' + picked.session.id + ' 里还没有消息。');
      const selfFile = transcriptPath(sessionId);
      const selfContent = selfFile ? readSession(selfFile) : null;
      const divergence = divergenceIfComplete(selfContent, content);
      return text(
        formatSession({
          session: picked.session,
          content,
          divergence,
          crossProject: picked.crossProject,
          selfCwd: cwd,
          limit: clampLimit(params.limit),
          role: params.role ?? 'all',
          query: params.query,
        }),
      );
    },
  };
}
