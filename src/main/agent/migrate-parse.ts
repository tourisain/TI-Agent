// 迁移用的纯解析器：把各 agent 的会话记录与 MCP 配置解析成统一形状。
// 单独成文件是为了脱离 Electron 直接测；这里不碰文件系统。

export interface ChatMessage {
  role: 'user' | 'assistant' | 'tool';
  text: string;
}

export interface ParsedSession {
  title?: string;
  sessionId?: string;
  cwd?: string;
  time?: string;
  messages: ChatMessage[];
}

/** MCP 服务器（stdio 传输）。 */
export interface McpEntry {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
}

/** MCP 配置文件的几种形状。 */
export type McpFormat = 'json-mcpServers' | 'json-mcp' | 'toml';

/**
 * 角色归一：各 agent 的叫法不一（user/human、assistant/model/agent/gemini）。
 * 按前缀匹配，因为 Codex 的事件名是 user_message / agent_message。
 */
export function normalizeRole(value: unknown): ChatMessage['role'] | null {
  if (typeof value !== 'string') return null;
  const role = value.toLowerCase();
  if (role.startsWith('user') || role === 'human') return 'user';
  if (
    role.startsWith('assistant') ||
    role.startsWith('agent') ||
    role.startsWith('model') ||
    role.startsWith('gemini') ||
    role === 'ai'
  )
    return 'assistant';
  if (role.startsWith('tool') || role.startsWith('function')) return 'tool';
  return null;
}

/**
 * 内容 → 纯文本：content 可能是字符串、块数组，或带 text/content 的对象。
 * 思考/推理块不迁 —— 那是模型内部分析，不是对话内容。
 */
export function contentText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (const block of value) {
      if (typeof block === 'string') {
        parts.push(block);
        continue;
      }
      if (!block || typeof block !== 'object') continue;
      const record = block as Record<string, unknown>;
      const type = typeof record.type === 'string' ? record.type : '';
      if (type === 'thinking' || type === 'reasoning' || type === 'redacted_thinking') continue;
      const text = record.text ?? record.content;
      if (typeof text === 'string') parts.push(text);
      else if (text !== undefined) parts.push(contentText(text));
    }
    return parts.join('\n');
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.text === 'string') return record.text;
    if (record.content !== undefined) return contentText(record.content);
  }
  return '';
}

/**
 * Codex 在正文里塞的上下文块：不是对话内容，迁走时去掉。
 * 留着的话每条消息前面都挂一大段沙箱策略，文档没法看。
 */
const injectedBlocks = [
  /<environment_context>[\s\S]*?<\/environment_context>/g,
  /<permissions instructions>[\s\S]*?<\/permissions instructions>/g,
];

function stripInjected(text: string): string {
  let out = text;
  for (const pattern of injectedBlocks) out = out.replace(pattern, '');
  return out.trim();
}

/** 组一条消息：去掉注入块后为空就丢掉。 */
function message(role: ChatMessage['role'], text: string): ChatMessage[] {
  const body = stripInjected(text);
  return body ? [{ role, text: body }] : [];
}

/**
 * 一个 JSON 对象 → 消息列表。各家形状不同，按优先级逐个尝试：
 * role+content（Codex / Gemini）→ messages 数组 → message 包裹（Claude Code）
 * → payload 包裹（Codex 的 response_item）→ parts（OpenCode）。
 */
export function objectMessages(value: unknown): ChatMessage[] {
  if (!value || typeof value !== 'object') return [];
  const record = value as Record<string, unknown>;
  // 侧支与元信息行不是对话内容（Claude Code 的 isSidechain / isMeta）。
  if (record.isMeta === true || record.isSidechain === true) return [];
  const type = typeof record.type === 'string' ? record.type : '';

  const role = normalizeRole(record.role) ?? normalizeRole(type);
  if (role && record.content !== undefined) return message(role, contentText(record.content));
  if (Array.isArray(record.messages)) {
    const out: ChatMessage[] = [];
    for (const item of record.messages) out.push(...objectMessages(item));
    return out;
  }
  if (typeof record.message === 'string') {
    const inner = normalizeRole(record.role) ?? normalizeRole(type) ?? 'user';
    return message(inner, record.message);
  }
  if (record.message && typeof record.message === 'object') {
    const inner = record.message as Record<string, unknown>;
    const innerRole = normalizeRole(inner.role) ?? normalizeRole(type);
    if (!innerRole) return [];
    return message(innerRole, contentText(inner.content ?? inner.text));
  }
  if (record.payload && typeof record.payload === 'object') return objectMessages(record.payload);
  if (Array.isArray(record.parts)) {
    const partRole = normalizeRole(record.role) ?? 'assistant';
    return message(partRole, contentText(record.parts));
  }
  return [];
}

/** 会话级元信息（标题 / id / 工作目录 / 时间）。 */
function sessionMeta(objects: unknown[]): Partial<ParsedSession> {
  const meta: Partial<ParsedSession> = {};
  const pick = (value: unknown) =>
    typeof value === 'string' && value.trim() ? value.trim() : undefined;
  const flat: Record<string, unknown>[] = [];
  for (const object of objects) {
    if (!object || typeof object !== 'object') continue;
    const record = object as Record<string, unknown>;
    flat.push(record);
    // Codex 把会话元信息放在 payload 里（session_meta / turn_context）。
    if (record.info && typeof record.info === 'object')
      flat.push(record.info as Record<string, unknown>);
    if (record.payload && typeof record.payload === 'object')
      flat.push(record.payload as Record<string, unknown>);
  }
  for (const record of flat) {
    if (!meta.sessionId)
      meta.sessionId = pick(record.sessionId) ?? pick(record.session_id) ?? pick(record.sessionID);
    if (!meta.cwd)
      meta.cwd =
        pick(record.cwd) ??
        pick(record.workingDirectory) ??
        pick(record.working_directory) ??
        pick(record.projectPath);
    if (!meta.time)
      meta.time =
        pick(record.timestamp) ??
        pick(record.createdAt) ??
        pick(record.startTime) ??
        pick(record.created_at);
    if (!meta.title) meta.title = pick(record.title) ?? pick(record.name);
  }
  return meta;
}

/** Markdown 会话（Aider 的聊天历史）：按角色标题分段。 */
function parseMarkdownMessages(text: string): ChatMessage[] {
  const messages: ChatMessage[] = [];
  let role: ChatMessage['role'] | null = null;
  let buffer: string[] = [];
  const flush = () => {
    const body = buffer.join('\n').trim();
    if (role && body) messages.push({ role, text: body });
    buffer = [];
  };
  for (const line of text.split(/\r?\n/)) {
    const heading = /^#{1,6}\s*(.+?)\s*$/.exec(line);
    if (heading) {
      flush();
      role = normalizeRole(heading[1]);
      continue;
    }
    if (role) buffer.push(line);
  }
  flush();
  return messages;
}

/** 解析一份会话文件：JSONL 逐行、JSON 整体、Markdown 按标题分段。 */
export function parseSessionText(
  text: string,
  format: 'jsonl' | 'json' | 'markdown',
): ParsedSession {
  if (format === 'markdown') return { messages: parseMarkdownMessages(text) };
  const objects: unknown[] = [];
  if (format === 'jsonl') {
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        objects.push(JSON.parse(trimmed));
      } catch {
        continue;
      }
    }
  } else {
    try {
      objects.push(JSON.parse(text));
    } catch {
      return { messages: [] };
    }
  }
  const messages: ChatMessage[] = [];
  for (const object of objects) messages.push(...objectMessages(object));
  return { ...sessionMeta(objects), messages };
}

/** 去掉一层引号。 */
function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    if ((first === '"' || first === "'") && trimmed.endsWith(first)) return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** 按顶层逗号切分（字符串与括号内不算分隔）。 */
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  let quote = '';
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (quote) {
      current += char;
      if (char === '\\' && index + 1 < text.length) {
        current += text[++index]!;
        continue;
      }
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === '[' || char === '{') depth++;
    else if (char === ']' || char === '}') depth--;
    else if (char === ',' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (current.trim()) parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** 括号是否闭合（用于判断 TOML 值是否跨行）。 */
function balanced(text: string): boolean {
  let depth = 0;
  let quote = '';
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (quote) {
      if (char === '\\') index++;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === '[' || char === '{') depth++;
    else if (char === ']' || char === '}') depth--;
  }
  return depth <= 0;
}

/**
 * 解析 MCP 配置。JSON 形状有 mcpServers（Claude / Gemini / Cursor）与
 * mcp（OpenCode，command 是数组）；TOML 是 Codex 的 [mcp_servers.*]。
 */
export function parseMcpConfig(text: string, format: McpFormat): McpEntry[] {
  if (format === 'toml') return parseMcpToml(text);
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return [];
  }
  if (!root || typeof root !== 'object') return [];
  const record = root as Record<string, unknown>;
  const block = format === 'json-mcp' ? record.mcp : record.mcpServers;
  if (!block || typeof block !== 'object') return [];
  const entries: McpEntry[] = [];
  for (const [name, value] of Object.entries(block as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const server = value as Record<string, unknown>;
    const command = server.command;
    let exec = '';
    const args: string[] = [];
    if (typeof command === 'string') exec = command;
    else if (Array.isArray(command)) {
      exec = typeof command[0] === 'string' ? command[0] : '';
      for (const item of command.slice(1)) args.push(String(item));
    }
    if (Array.isArray(server.args)) for (const item of server.args) args.push(String(item));
    if (!exec) continue;
    const env: Record<string, string> = {};
    const rawEnv = server.env ?? server.environment;
    if (rawEnv && typeof rawEnv === 'object')
      for (const [key, item] of Object.entries(rawEnv as Record<string, unknown>))
        if (typeof item === 'string' || typeof item === 'number') env[key] = String(item);
    entries.push({ name, command: exec, args, env });
  }
  return entries;
}

/** Codex 的 config.toml：只认 [mcp_servers.*] 表里的 command / args / env。 */
export function parseMcpToml(text: string): McpEntry[] {
  const entries: McpEntry[] = [];
  let current: McpEntry | null = null;
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!.trim();
    if (!line || line.startsWith('#')) continue;
    const header = /^\[mcp_servers\.([^\]]+)\]$/.exec(line);
    if (header) {
      current = { name: unquote(header[1]!), command: '', args: [], env: {} };
      entries.push(current);
      continue;
    }
    if (line.startsWith('[')) {
      current = null;
      continue;
    }
    if (!current) continue;
    const pair = /^([A-Za-z_][A-Za-z0-9_-]*)\s*=\s*(.+)$/.exec(line);
    if (!pair) continue;
    const key = pair[1]!;
    let value = pair[2]!.trim();
    // 数组与内联表可能跨行：括号没闭合就继续吃下一行。
    while (!balanced(value) && index + 1 < lines.length) {
      index++;
      value += ` ${lines[index]!.trim()}`;
    }
    if (key === 'command') current.command = unquote(value);
    else if (key === 'args') {
      const body = value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1) : value;
      current.args = splitTop(body).map(unquote);
    } else if (key === 'env') {
      const body = value.trim();
      const inner = body.startsWith('{') && body.endsWith('}') ? body.slice(1, -1) : body;
      for (const part of splitTop(inner)) {
        const item = /^([A-Za-z_][A-Za-z0-9_-]*)\s*=\s*(.+)$/.exec(part);
        if (item) current.env[item[1]!] = unquote(item[2]!.trim());
      }
    }
  }
  return entries.filter((entry) => entry.command);
}
