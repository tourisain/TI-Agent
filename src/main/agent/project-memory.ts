/**
 * 项目记忆：每个项目一份，可读可改，也能自己复查。
 *
 * 三样东西：
 * - 记忆（<safe>.md）：模型记下的结论，追加式，跨会话复用。
 * - 知识（<safe>.knowledge.md）：会过时的事实（项目结构、常用命令、用户偏好），
 *   文件头部记着最近核验时间。
 * - 建议（<safe>.suggestions.md）：扫描项目会话得到的建议，逐条采纳或忽略。
 *
 * 复核不自动跑模型：知识过期后主进程只挂一个待办标记并推一条事件给界面，
 * 模型在合适的时候调用 project_knowledge_verify 工具写回新的核验时间。
 */
import { BrowserWindow, app, ipcMain } from 'electron';
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { checkWorkspaceSender } from '../ipc';
import { getDatabase } from '../database';
import {
  appendMemory,
  knowledgeNeedsReview,
  markPendingReview,
  readKnowledge,
  readLessons,
  readMemory,
  readPendingReview,
  resolvedMemoryFile,
  safeKey,
  verifyKnowledge,
  writeKnowledge,
  writeMemoryText,
} from './notes';
import { onTaskStatus } from './task-status';

export type SuggestionStatus = 'pending' | 'applied' | 'ignored';

export interface MemorySuggestion {
  id: string;
  /** 规则种类：command=常用命令，error=反复报错，question=反复提问，keyword=标题高频词，todo=待办。 */
  kind: 'command' | 'error' | 'question' | 'keyword' | 'todo';
  /** 建议正文（落进 suggestions.md 的那一句）。 */
  text: string;
  /** 出现次数。 */
  count: number;
  status: SuggestionStatus;
}

/** 项目知识该复核了：推给界面，界面据此提示用户。 */
export interface KnowledgeReviewDue {
  projectId: string;
  /** 最近核验时间；null = 从未核验。 */
  verifiedAt: string | null;
}

export interface ProjectMemorySnapshot {
  projectId: string;
  /** 记忆正文。 */
  memory: string;
  /** 决策与教训。 */
  lessons: string[];
  knowledge: {
    content: string;
    verifiedAt: string | null;
    /** 超过 7 天没核验（或从没核验）就该复核。 */
    needsReview: boolean;
  };
  suggestions: MemorySuggestion[];
  /** 四个文件的真实路径（给界面显示，用户好自己打开）。 */
  paths: { memory: string; lessons: string; knowledge: string; suggestions: string };
}

/** 记忆目录里的四个文件：<safe>.md / .lessons.md / .knowledge.md / .suggestions.md。 */
function memoryPaths(root: string, projectId: string) {
  const safe = safeKey(projectId);
  return {
    memory: resolvedMemoryFile(root, safe + '.md'),
    lessons: resolvedMemoryFile(root, safe + '.lessons.md'),
    knowledge: resolvedMemoryFile(root, safe + '.knowledge.md'),
    suggestions: resolvedMemoryFile(root, safe + '.suggestions.md'),
  };
}

/** 项目记忆的全貌：界面一次读完，不用分四次 IPC。 */
export function projectMemorySnapshot(root: string, projectId: string): ProjectMemorySnapshot {
  const knowledge = readKnowledge(root, projectId);
  return {
    projectId,
    memory: readMemory(root, projectId),
    lessons: readLessons(root, projectId),
    knowledge: {
      content: knowledge.content,
      verifiedAt: knowledge.verifiedAt,
      // 没有知识文件就没什么可复核的。
      needsReview: Boolean(knowledge.content) && knowledgeNeedsReview(knowledge.verifiedAt),
    },
    suggestions: readSuggestions(root, projectId),
    paths: memoryPaths(root, projectId),
  };
}

/** 保存记忆正文（界面编辑后写回）：原样落盘，不改条目的格式。 */
export function saveProjectMemory(root: string, projectId: string, content: string): void {
  writeMemoryText(root, projectId, content);
}

/** 保存项目知识正文：核验时间不动 —— 改了内容不等于核验过。 */
export function saveProjectKnowledge(root: string, projectId: string, content: string): void {
  const knowledge = readKnowledge(root, projectId);
  writeKnowledge(root, projectId, content, knowledge.verifiedAt);
}

/** 标记项目知识已核验：记下新的核验时间，并清掉待办标记。 */
export function verifyProjectKnowledge(root: string, projectId: string): string {
  const knowledge = readKnowledge(root, projectId);
  return verifyKnowledge(root, projectId, knowledge.content);
}

// ===== 建议文件 =====

/** 一条建议：状态、id、种类、次数、正文 —— 状态要留着，采纳与忽略都得记。 */
const SUGGESTION_LINE = /^- \[(pending|applied|ignored)\] ([0-9a-f]{8}) (\w+) (\d+) (.*)$/;

export function readSuggestions(root: string, projectId: string): MemorySuggestion[] {
  try {
    const path = resolvedMemoryFile(root, safeKey(projectId) + '.suggestions.md');
    if (!existsSync(path)) return [];
    const suggestions: MemorySuggestion[] = [];
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const match = SUGGESTION_LINE.exec(line.trim());
      if (!match) continue;
      suggestions.push({
        id: match[2]!,
        kind: match[3] as MemorySuggestion['kind'],
        count: Number(match[4] ?? 0),
        text: match[5] ?? '',
        status: match[1] as SuggestionStatus,
      });
    }
    return suggestions;
  } catch {
    return [];
  }
}

export function writeSuggestions(
  root: string,
  projectId: string,
  suggestions: MemorySuggestion[],
): void {
  const path = resolvedMemoryFile(root, safeKey(projectId) + '.suggestions.md');
  if (!suggestions.length) {
    writeFileSync(path, '', 'utf8');
    return;
  }
  const lines = suggestions.map(
    (item) =>
      '- [' + item.status + '] ' + item.id + ' ' + item.kind + ' ' + item.count + ' ' + item.text,
  );
  writeFileSync(path, '# 项目记忆建议\n\n' + lines.join('\n') + '\n', 'utf8');
}

/** 采纳一条建议：写进项目记忆，并记下已采纳。 */
export function applySuggestion(root: string, projectId: string, id: string): void {
  const suggestions = readSuggestions(root, projectId);
  const target = suggestions.find((item) => item.id === id);
  if (!target) throw new Error('这条建议已经不在了');
  if (target.status === 'applied') return;
  appendMemory(root, projectId, target.text);
  writeSuggestions(
    root,
    projectId,
    suggestions.map((item) => (item.id === id ? { ...item, status: 'applied' as const } : item)),
  );
}

/** 忽略一条建议：留痕，不再提示。 */
export function ignoreSuggestion(root: string, projectId: string, id: string): void {
  const suggestions = readSuggestions(root, projectId);
  if (!suggestions.some((item) => item.id === id)) throw new Error('这条建议已经不在了');
  writeSuggestions(
    root,
    projectId,
    suggestions.map((item) => (item.id === id ? { ...item, status: 'ignored' as const } : item)),
  );
}

// ===== 会话扫描 =====

/** 扫一条会话记录后拿到的消息：正文与跑过的命令。 */
export interface ScannedMessage {
  role: string;
  text: string;
  /** 这条消息里跑过的命令。 */
  commands: string[];
}

export interface ScannedSession {
  id: string;
  title: string;
  updatedAt: string;
  messages: ScannedMessage[];
}

/** 每个会话最多读多少字节：只看最近的一段，会话记录不是日志全文。 */
const TRANSCRIPT_TAIL_BYTES = 512 * 1024;

/** 读会话记录的最后一段：整份读进来会同时占着几十 MB 的原始字符串。 */
function tailText(file: string, maxBytes: number): string {
  const size = statSync(file).size;
  const start = Math.max(0, size - maxBytes);
  const buffer = Buffer.alloc(size - start);
  const handle = openSync(file, 'r');
  try {
    readSync(handle, buffer, 0, buffer.length, start);
  } finally {
    closeSync(handle);
  }
  const text = buffer.toString('utf8');
  // 起点切在半行上：头一行可能缺了前半截，丢掉。
  if (start <= 0) return text;
  const cut = text.indexOf('\n');
  return cut >= 0 ? text.slice(cut + 1) : text;
}

/** 扫一条会话记录：正文与跑过的命令。坏行跳过（记录是追加写的，断电会留半截）。 */
export function scanTranscript(file: string): ScannedMessage[] {
  if (!file || !existsSync(file)) return [];
  const messages: ScannedMessage[] = [];
  let text = '';
  try {
    text = tailText(file, TRANSCRIPT_TAIL_BYTES);
  } catch {
    return [];
  }
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let entry: unknown;
    try {
      entry = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const message = (entry as { message?: { role?: string; content?: unknown } } | null)?.message;
    if (!message) continue;
    const parts: string[] = [];
    const commands: string[] = [];
    if (typeof message.content === 'string') parts.push(message.content);
    else if (Array.isArray(message.content))
      for (const block of message.content) {
        const item = block as {
          type?: string;
          text?: string;
          arguments?: Record<string, unknown>;
        };
        if (item.type === 'text' && typeof item.text === 'string') parts.push(item.text);
        if (item.type === 'toolCall') {
          const command = item.arguments?.command ?? item.arguments?.cmd;
          if (typeof command === 'string') commands.push(command);
        }
      }
    messages.push({ role: message.role ?? '', text: parts.join('\n'), commands });
  }
  return messages;
}

/** 同一条建议至少出现这么多次才算数：一次是巧合，两次才是习惯。 */
const REPEAT_THRESHOLD = 2;
/** 建议条数上限：太多就成日志了，用户不会一条条看。 */
const MAX_SUGGESTIONS = 20;

/** 标题里的高频词不算这些：问句与连接词到处都是，说不出项目什么。 */
const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'this',
  'that',
  'from',
  'into',
  'not',
  'you',
  'are',
  'can',
  'how',
  'what',
  'why',
  'when',
  'where',
  '如何',
  '怎么',
  '什么',
  '为什么',
  '这个',
  '那个',
  '一下',
  '帮我',
  '请问',
  '可以',
  '需要',
]);

/** 命令归一：压掉空白与末尾分号，两次写法略有差别也算同一条命令。 */
function normalizeCommand(command: string): string {
  const text = command.trim().replace(/\s+/g, ' ').replace(/;$/, '').trim();
  return text.length >= 4 ? text.slice(0, 120) : '';
}

/** 报错归一：路径与数字换掉，只留「错在哪」的那一句。 */
function normalizeError(line: string): string {
  return line
    .replace(/[A-Za-z]:[\\/][^\s'"]+/g, '<path>')
    .replace(/\d+/g, 'N')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

/** 提问归一：去掉标点与空白，只比「问了什么」。 */
function normalizeQuestion(text: string): string {
  return text.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
}

/** 标题分词：英文按词，中文按二元组（不维护词典，够用就行）。 */
function titleWords(title: string): string[] {
  const lower = title.toLowerCase();
  const words = (lower.match(/[a-z0-9_]{3,}/g) ?? []).filter((word) => !STOP_WORDS.has(word));
  for (const run of lower.match(/[\u4e00-\u9fff]+/g) ?? [])
    for (let index = 0; index + 1 < run.length; index++) {
      const word = run.slice(index, index + 2);
      if (!STOP_WORDS.has(word)) words.push(word);
    }
  return words;
}

/** 报错行：带错误字样的行。 */
function errorLines(text: string): string[] {
  const lines: string[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/error|错误|失败|traceback|exception|not found|cannot find/i.test(trimmed))
      lines.push(trimmed);
  }
  return lines;
}

/** 待办行：对话里写下的「待办 / TODO / 下一步」。 */
function todoLines(text: string): string[] {
  const lines: string[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/待办|todo|下一步|next step/i.test(trimmed)) lines.push(trimmed.slice(0, 120));
  }
  return lines;
}

/** 建议 id：同样的建议在下次扫描里还是同一条 —— 采纳与忽略要记得住。 */
function suggestionId(kind: string, target: string): string {
  return createHash('sha1')
    .update(kind + '|' + target)
    .digest('hex')
    .slice(0, 8);
}

/**
 * 从会话里统计建议（纯规则，不调模型）。
 *
 * 规则：同一条命令出现 2 次以上、同一句报错出现 2 次以上、同一个问题问过 2 次以上、
 * 标题里反复出现的词、对话里写下的待办。
 */
export function buildSuggestions(sessions: ScannedSession[]): MemorySuggestion[] {
  const commands = new Map<string, number>();
  const errors = new Map<string, { text: string; count: number }>();
  const questions = new Map<string, { text: string; count: number }>();
  const titles = new Map<string, number>();
  const todos = new Map<string, string>();

  for (const session of sessions) {
    for (const word of new Set(titleWords(session.title)))
      titles.set(word, (titles.get(word) ?? 0) + 1);
    for (const message of session.messages) {
      for (const command of message.commands) {
        const normalized = normalizeCommand(command);
        if (normalized) commands.set(normalized, (commands.get(normalized) ?? 0) + 1);
      }
      if (message.role === 'user') {
        const first = message.text.split('\n')[0]?.trim() ?? '';
        const normalized = normalizeQuestion(first);
        if (normalized.length >= 4) {
          const hit = questions.get(normalized);
          questions.set(normalized, {
            text: first.slice(0, 120),
            count: (hit?.count ?? 0) + 1,
          });
        }
      }
      for (const line of errorLines(message.text)) {
        const signature = normalizeError(line);
        const hit = errors.get(signature);
        errors.set(signature, {
          text: line.trim().slice(0, 120),
          count: (hit?.count ?? 0) + 1,
        });
      }
      for (const line of todoLines(message.text)) todos.set(line, line);
    }
  }

  const found: { kind: MemorySuggestion['kind']; target: string; text: string; count: number }[] =
    [];
  for (const [command, count] of commands)
    if (count >= REPEAT_THRESHOLD)
      found.push({
        kind: 'command',
        target: command,
        text: '常用命令：' + command + '（' + count + ' 次）',
        count,
      });
  for (const [signature, value] of errors)
    if (value.count >= REPEAT_THRESHOLD)
      found.push({
        kind: 'error',
        target: signature,
        text: '反复出现的报错：' + value.text + '（' + value.count + ' 次）',
        count: value.count,
      });
  for (const [key, value] of questions)
    if (value.count >= REPEAT_THRESHOLD)
      found.push({
        kind: 'question',
        target: key,
        text: '反复问过：' + value.text + '（' + value.count + ' 次）',
        count: value.count,
      });
  for (const [word, count] of titles)
    if (count >= REPEAT_THRESHOLD)
      found.push({
        kind: 'keyword',
        target: word,
        text: '会话标题里反复出现：' + word + '（' + count + ' 个会话）',
        count,
      });
  for (const todo of todos.values())
    found.push({ kind: 'todo', target: todo, text: '待办：' + todo, count: 1 });

  return found.slice(0, MAX_SUGGESTIONS).map((item) => ({
    id: suggestionId(item.kind, item.target),
    kind: item.kind,
    text: item.text,
    count: item.count,
    status: 'pending' as const,
  }));
}

/**
 * 合并新旧建议：同样的建议沿用旧状态（采纳过、忽略过的不要再问一次），
 * 旧文件里已处理但这次没扫到的也留着 —— 那是处理记录。
 */
export function mergeSuggestions(
  previous: MemorySuggestion[],
  detected: MemorySuggestion[],
): MemorySuggestion[] {
  const before = new Map(previous.map((item) => [item.id, item]));
  const known = new Set(detected.map((item) => item.id));
  return [
    ...detected.map((item) => {
      const prior = before.get(item.id);
      return prior ? { ...item, status: prior.status } : item;
    }),
    ...previous.filter((item) => !known.has(item.id)),
  ];
}

/** 会话索引里的一行。 */
interface SessionRow {
  id: string;
  title: string;
  file: string;
  updated_at: string;
}

/** 项目下的会话（最近的 50 条）。 */
function projectSessions(projectId: string): SessionRow[] {
  try {
    return getDatabase()
      .prepare(
        'SELECT id, title, file, updated_at FROM sessions' +
          ' WHERE project_id = ? AND archived = 0 ORDER BY updated_at DESC LIMIT 50',
      )
      .all(projectId) as SessionRow[];
  } catch {
    return [];
  }
}

/**
 * 扫描项目会话，给出可解释的建议并落库。
 *
 * 规则统计，不调模型：同一条命令、同一句报错、同一个问题、标题高频词、待办。
 */
export function scanProjectSessions(
  projectId: string,
  root = app.getPath('userData'),
): MemorySuggestion[] {
  const sessions = projectSessions(projectId).map((row) => ({
    id: row.id,
    title: row.title,
    updatedAt: row.updated_at,
    messages: scanTranscript(row.file),
  }));
  const detected = buildSuggestions(sessions);
  const merged = mergeSuggestions(readSuggestions(root, projectId), detected);
  writeSuggestions(root, projectId, merged);
  return merged;
}

// ===== 复核提醒 =====

/**
 * 找出该复核的项目，并挂上待办标记。
 *
 * 只标记与推送：不跑模型，也不改知识文件 —— 复核由模型在合适的时候调用工具做。
 */
export function markDueKnowledgeReviews(
  root: string,
  projectIds: string[],
  now = Date.now(),
): KnowledgeReviewDue[] {
  const due: KnowledgeReviewDue[] = [];
  for (const projectId of projectIds) {
    const knowledge = readKnowledge(root, projectId);
    if (!knowledge.content) continue;
    if (!knowledgeNeedsReview(knowledge.verifiedAt, now)) continue;
    if (readPendingReview(root, projectId).pending) continue;
    markPendingReview(root, projectId, new Date(now).toISOString());
    due.push({ projectId, verifiedAt: knowledge.verifiedAt });
  }
  return due;
}

/** 推到界面的事件。 */
function broadcast(channel: string, payload: unknown): void {
  for (const window of BrowserWindow.getAllWindows())
    if (!window.isDestroyed()) window.webContents.send(channel, payload);
}

/** 项目列表：工作区里 kind='project' 的条目。 */
function projectIds(): string[] {
  try {
    const rows = getDatabase()
      .prepare("SELECT id FROM workspace_entries WHERE kind='project'")
      .all() as { id: string }[];
    return rows.map((row) => row.id);
  } catch {
    return [];
  }
}

/** 扫一遍到期项目：提醒一次，不自动跑模型。 */
export function sweepKnowledgeReviews(root = app.getPath('userData')): KnowledgeReviewDue[] {
  const due = markDueKnowledgeReviews(root, projectIds());
  for (const item of due) broadcast('project-memory:review-due', item);
  return due;
}

/**
 * 注册 project-memory:* 通道。
 *
 * 在函数里注册（不在模块顶层）：别的模块 import 这个文件时不该有副作用。
 */
export function registerProjectMemoryIpc(): void {
  const root = () => app.getPath('userData');
  const handle = (name: string, fn: (...args: unknown[]) => unknown) =>
    ipcMain.handle('project-memory:' + name, (event, ...args) => {
      checkWorkspaceSender(event);
      return fn(...args);
    });

  handle('read', (projectId) => {
    const id = String(projectId);
    // 打开面板就是提醒复核的时机：过期项目当场挂上待办。
    for (const due of markDueKnowledgeReviews(root(), [id]))
      broadcast('project-memory:review-due', due);
    return projectMemorySnapshot(root(), id);
  });
  handle('save-memory', (projectId, content) => {
    saveProjectMemory(root(), String(projectId), String(content));
    return projectMemorySnapshot(root(), String(projectId));
  });
  handle('save-knowledge', (projectId, content) => {
    saveProjectKnowledge(root(), String(projectId), String(content));
    return projectMemorySnapshot(root(), String(projectId));
  });
  handle('verify-knowledge', (projectId) => {
    verifyProjectKnowledge(root(), String(projectId));
    return projectMemorySnapshot(root(), String(projectId));
  });
  handle('scan', (projectId) => {
    scanProjectSessions(String(projectId), root());
    return projectMemorySnapshot(root(), String(projectId));
  });
  handle('apply-suggestion', (projectId, id) => {
    applySuggestion(root(), String(projectId), String(id));
    return projectMemorySnapshot(root(), String(projectId));
  });
  handle('ignore-suggestion', (projectId, id) => {
    ignoreSuggestion(root(), String(projectId), String(id));
    return projectMemorySnapshot(root(), String(projectId));
  });

  // 空闲时提醒一次：知识过期就推事件，模型自己找时机复核。
  onTaskStatus((status) => {
    if (status.state !== 'idle') return;
    try {
      sweepKnowledgeReviews(root());
    } catch (error) {
      console.error('项目知识复核提醒失败', error);
    }
  });
}
