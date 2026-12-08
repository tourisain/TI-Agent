// 从其它 agent 软件迁移：探测本机已装的 agent，把它们的指令、技能、MCP 配置与会话历史
// 导入 TI Agent。做法参照 session-migrate / codex2dsh / dsh-chat-import：
// 先只读扫描出清单，再由用户勾选执行；同名跳过，不覆盖已有配置。
//
// 会话历史转成 Markdown 文档落进资料页（不是可续聊会话）——各家会话格式互不相通，
// 强行还原成原生会话只会得到一个跑不起来的半成品，当文档更诚实。
import { app } from 'electron';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  type Dirent,
} from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import type {
  MigrationAsset,
  MigrationCategory,
  MigrationResult,
  MigrationSourceView,
} from '../../shared/capabilities';
import { getDatabase } from '../database';
import { getAgentInstruction, setAgentInstruction } from '../settings/prefs';
import { diskName } from '../storage';
import { importGeneratedDocuments } from '../workspace/api';
import { importMcpServers } from './mcp';
import { builtinSkillsDirectory } from './skills';
import {
  type McpFormat,
  parseMcpConfig,
  parseSessionText,
  type ParsedSession,
} from './migrate-parse';

/** 自定义指令的长度上限（与 settings/prefs 的 instructionSchema 一致）。 */
const INSTRUCTION_LIMIT = 2000;
/** 迁入的会话文档在资料树里放的文件夹名。 */
const SESSION_FOLDER = '迁移的会话';
/** 单个来源最多列出的会话数：会话多的机器上清单会长到没法看。 */
const SESSION_LIMIT = 300;
/** 单个会话文件的大小上限：超了不迁（rollout 文件能到几十 MB，一次全读会撑爆内存）。 */
const MAX_SESSION_BYTES = 2 * 1024 * 1024;
/** 一次迁移写入的会话正文总量上限。 */
const MAX_SESSION_TOTAL_BYTES = 64 * 1024 * 1024;

const CATEGORY_ORDER: MigrationCategory[] = ['instruction', 'skills', 'mcp', 'sessions'];

const CATEGORY_LABELS: Record<MigrationCategory, string> = {
  instruction: '全局指令',
  skills: '技能',
  mcp: 'MCP 服务器',
  sessions: '会话历史',
};

const ROLE_LABELS = { user: '用户', assistant: '助手', tool: '工具' } as const;

interface SourceSpec {
  id: string;
  label: string;
  /** 指令文件（绝对路径）。 */
  instructions: string[];
  /** 技能目录（含 SKILL.md，绝对路径）。 */
  skills: string[];
  /** MCP 配置文件与形状。 */
  mcp: { path: string; format: McpFormat } | null;
  /** 会话文件（绝对路径）。 */
  sessions: string[];
}

const home = () => app.getPath('home');
const appData = () => app.getPath('appData');

/** 目录下（可递归）的文件。 */
function filesUnder(dir: string, match: (name: string) => boolean, depth = 1): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (current: string, level: number) => {
    if (level > depth) return;
    let entries: Dirent[];
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path, level + 1);
      else if (entry.isFile() && match(entry.name)) out.push(path);
    }
  };
  walk(dir, 1);
  return out;
}

/** 含 SKILL.md 的目录（agent 的技能都长这样）。 */
function skillDirs(dir: string, depth = 2): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (current: string, level: number) => {
    if (level > depth) return;
    let entries: Dirent[];
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const path = join(current, entry.name);
      if (existsSync(join(path, 'SKILL.md'))) out.push(path);
      else walk(path, level + 1);
    }
  };
  walk(dir, 1);
  return out;
}

const present = (paths: string[]) => paths.filter((path) => existsSync(path));

const fileFormat = (path: string, format: McpFormat) =>
  existsSync(path) ? { path, format } : null;

/** Aider 的聊天历史写在 git 仓库根目录：全局一份，资料页里登记过的项目各一份。 */
function aiderHistories(): string[] {
  const out: string[] = [];
  const global = join(home(), '.aider.chat.history.md');
  if (existsSync(global)) out.push(global);
  const projects = getDatabase()
    .prepare(
      "SELECT local_path AS path FROM workspace_entries WHERE kind='project' AND remote_id IS NULL AND local_path IS NOT NULL",
    )
    .all() as { path: string }[];
  for (const project of projects) {
    const path = join(project.path, '.aider.chat.history.md');
    if (existsSync(path)) out.push(path);
  }
  return out;
}

/** Cursor 的 MCP 配置藏在 globalStorage 的哈希子目录里。 */
function cursorMcp(): { path: string; format: McpFormat } | null {
  const found = filesUnder(
    join(appData(), 'Cursor', 'User', 'globalStorage'),
    (name) => name === 'mcp.json',
    3,
  );
  return found[0] ? { path: found[0], format: 'json-mcpServers' } : null;
}

/** 资料页里登记过的本地项目目录（多目录工作区因此能逐个查到）。 */
function projectPaths(): string[] {
  const rows = getDatabase()
    .prepare(
      "SELECT local_path AS path FROM workspace_entries WHERE kind = 'project' AND remote_id IS NULL AND local_path IS NOT NULL",
    )
    .all() as { path: string }[];
  return rows.map((row) => row.path);
}

/**
 * Kiro 沿用 VS Code 的目录布局：MCP 配置在 globalStorage 里，规则在项目的 .kiro/steering。
 *
 * 它的会话历史存在 workspaceStorage 的 SQLite 里，不是可读的文本 —— 这里不迁会话，
 * 宁可让用户看到「只有规则与 MCP」，也不要导出半截对话。
 */
function kiroMcp(): { path: string; format: McpFormat } | null {
  const found = filesUnder(
    join(appData(), 'Kiro', 'User', 'globalStorage'),
    (name) => name === 'mcp.json',
    3,
  );
  return found[0] ? { path: found[0], format: 'json-mcpServers' } : null;
}

function kiroSteering(): string[] {
  const out: string[] = [];
  const globalDir = join(home(), '.kiro', 'steering');
  if (existsSync(globalDir)) out.push(...filesUnder(globalDir, (name) => name.endsWith('.md'), 1));
  for (const project of projectPaths()) {
    const dir = join(project, '.kiro', 'steering');
    if (!existsSync(dir)) continue;
    out.push(...filesUnder(dir, (name) => name.endsWith('.md'), 1));
  }
  return out;
}

/**
 * 已知来源清单。加一个 agent 只需在这里补一条路径规则，解析走通用实现。
 * 会话格式认不出来时宁可漏迁，也不要迁出错的东西。
 */
function sourceSpecs(): SourceSpec[] {
  const homeDir = home();
  return [
    {
      id: 'claude-code',
      label: 'Claude Code',
      instructions: present([join(homeDir, '.claude', 'CLAUDE.md')]),
      skills: skillDirs(join(homeDir, '.claude', 'skills')),
      mcp: fileFormat(join(homeDir, '.claude.json'), 'json-mcpServers'),
      sessions: filesUnder(
        join(homeDir, '.claude', 'projects'),
        (name) => name.endsWith('.jsonl'),
        3,
      ),
    },
    {
      id: 'codex',
      label: 'Codex CLI',
      instructions: present([join(homeDir, '.codex', 'AGENTS.md')]),
      skills: skillDirs(join(homeDir, '.codex', 'skills')),
      mcp: fileFormat(join(homeDir, '.codex', 'config.toml'), 'toml'),
      sessions: filesUnder(
        join(homeDir, '.codex', 'sessions'),
        (name) => name.endsWith('.jsonl'),
        4,
      ),
    },
    {
      id: 'gemini-cli',
      label: 'Gemini CLI',
      instructions: present([join(homeDir, '.gemini', 'GEMINI.md')]),
      skills: [],
      mcp: fileFormat(join(homeDir, '.gemini', 'settings.json'), 'json-mcpServers'),
      sessions: filesUnder(join(homeDir, '.gemini', 'tmp'), (name) => name.endsWith('.json'), 3),
    },
    {
      id: 'qwen-code',
      label: 'Qwen Code',
      instructions: present([join(homeDir, '.qwen', 'QWEN.md')]),
      skills: [],
      mcp: fileFormat(join(homeDir, '.qwen', 'settings.json'), 'json-mcpServers'),
      sessions: filesUnder(join(homeDir, '.qwen', 'tmp'), (name) => name.endsWith('.json'), 3),
    },
    {
      id: 'cursor',
      label: 'Cursor',
      instructions: filesUnder(
        join(homeDir, '.cursor', 'rules'),
        (name) => name.endsWith('.mdc'),
        1,
      ),
      skills: [],
      mcp: cursorMcp(),
      // 会话存在 VSCode 的 SQLite 里，读不了，不迁。
      sessions: [],
    },
    {
      id: 'windsurf',
      label: 'Windsurf',
      instructions: present([join(homeDir, '.codeium', 'windsurf', 'global_rules.md')]),
      skills: [],
      mcp: fileFormat(join(homeDir, '.codeium', 'windsurf', 'mcp_config.json'), 'json-mcpServers'),
      sessions: [],
    },
    {
      id: 'opencode',
      label: 'OpenCode',
      instructions: present([join(homeDir, '.config', 'opencode', 'AGENTS.md')]),
      skills: skillDirs(join(homeDir, '.config', 'opencode', 'skill')),
      mcp: fileFormat(join(homeDir, '.config', 'opencode', 'opencode.json'), 'json-mcp'),
      sessions: filesUnder(
        join(homeDir, '.local', 'share', 'opencode', 'storage', 'session'),
        (name) => name.endsWith('.json'),
        3,
      ),
    },
    {
      id: 'aider',
      label: 'Aider',
      instructions: [],
      skills: [],
      mcp: null,
      sessions: aiderHistories(),
    },
    {
      id: 'kiro',
      label: 'Kiro',
      // steering 文件就是它的规则文件，按 instructions 迁过去最贴切。
      instructions: kiroSteering(),
      skills: [],
      mcp: kiroMcp(),
      sessions: [],
    },
    {
      id: 'workbuddy',
      label: 'WorkBuddy',
      // 人格与用户设定就放在 ~/.workbuddy 根目录，按 instructions 迁最贴切；
      // 记忆是按天散在 memory/ 的随笔，会话是 sessions/*.json（格式未公开）——
      // 与 Kiro 同理：只迁规则、技能与 MCP，不导半截会话。
      instructions: present([
        join(homeDir, '.workbuddy', 'IDENTITY.md'),
        join(homeDir, '.workbuddy', 'SOUL.md'),
        join(homeDir, '.workbuddy', 'USER.md'),
      ]),
      skills: skillDirs(join(homeDir, '.workbuddy', 'skills')),
      mcp: fileFormat(join(homeDir, '.workbuddy', 'mcp.json'), 'json-mcpServers'),
      sessions: [],
    },
  ];
}

/** 会话文件名常是 UUID 或带时间戳的 rollout 名：这时用上级目录名或日期当标签。 */
function sessionLabel(path: string): string {
  const name = basename(path, extname(path));
  // Codex 的 rollout-<日期>T<时间>-<uuid>：日期比那串 id 好认。
  const rollout = /^rollout-(\d{4}-\d{2}-\d{2})/.exec(name);
  if (rollout) return rollout[1]!;
  // Claude Code 存的是 UUID：上级目录名就是编码后的项目路径。
  if (/^[0-9a-f-]{32,}$/i.test(name)) return basename(dirname(path));
  return name;
}

function sessionFormat(path: string): 'jsonl' | 'json' | 'markdown' {
  const extension = extname(path).toLowerCase();
  if (extension === '.jsonl') return 'jsonl';
  if (extension === '.md' || extension === '.markdown') return 'markdown';
  return 'json';
}

/** 只读扫描：列出各来源能迁什么，不读会话正文。 */
export async function scanMigrationSources(): Promise<MigrationSourceView[]> {
  const views: MigrationSourceView[] = [];
  for (const spec of sourceSpecs()) {
    const assets: Record<MigrationCategory, MigrationAsset[]> = {
      instruction: [],
      skills: [],
      mcp: [],
      sessions: [],
    };
    for (const path of spec.instructions)
      assets.instruction.push({ id: path, label: basename(path), path });
    for (const path of spec.skills) assets.skills.push({ id: path, label: basename(path), path });
    if (spec.mcp) {
      const text = readFileSync(spec.mcp.path, 'utf8');
      for (const server of parseMcpConfig(text, spec.mcp.format))
        assets.mcp.push({ id: server.name, label: server.name });
    }
    const sessions = spec.sessions.slice(0, SESSION_LIMIT);
    for (const path of sessions)
      assets.sessions.push({ id: path, label: sessionLabel(path), path });
    const total = CATEGORY_ORDER.reduce((sum, category) => sum + assets[category].length, 0);
    views.push({
      id: spec.id,
      label: spec.label,
      assets,
      ...(total === 0
        ? { note: '未检测到可迁移的内容' }
        : spec.sessions.length > SESSION_LIMIT
          ? { note: `会话较多，只列出前 ${SESSION_LIMIT} 个` }
          : {}),
    });
  }
  return views;
}

function sessionTitle(parsed: ParsedSession, path: string): string {
  const title = parsed.title?.trim();
  if (title) return title.slice(0, 60);
  const first = parsed.messages.find((message) => message.role === 'user')?.text.split('\n')[0];
  if (first?.trim()) return first.trim().slice(0, 60);
  return basename(path, extname(path)).slice(0, 60);
}

function sessionDocument(label: string, parsed: ParsedSession, path: string): string {
  const lines: string[] = [`# ${sessionTitle(parsed, path)}`, ''];
  lines.push(`> 来源：${label}`);
  if (parsed.sessionId) lines.push(`> 会话 ID：${parsed.sessionId}`);
  if (parsed.time) lines.push(`> 时间：${parsed.time}`);
  if (parsed.cwd) lines.push(`> 工作目录：${parsed.cwd}`);
  lines.push('');
  for (const message of parsed.messages)
    lines.push(`## ${ROLE_LABELS[message.role]}`, '', message.text, '');
  return lines.join('\n');
}

/** 指令：并到现有自定义指令后面（已有内容不覆盖），超长按上限截断。 */
function migrateInstructions(spec: SourceSpec, result: MigrationResult): void {
  for (const path of spec.instructions) {
    const text = readFileSync(path, 'utf8').trim();
    if (!text) {
      result.skipped++;
      continue;
    }
    const current = getAgentInstruction();
    const block = `## 来自 ${spec.label} 的指令\n\n${text}`;
    const merged = current ? `${current}\n\n---\n\n${block}` : block;
    const limited = merged.slice(0, INSTRUCTION_LIMIT);
    setAgentInstruction(limited);
    result.imported++;
    if (merged.length > limited.length)
      result.warnings.push(`指令超过 ${INSTRUCTION_LIMIT} 字上限，已截断`);
  }
}

/** 技能：整目录复制进 ~/.ti-agent/skills；同名已存在就跳过。 */
function migrateSkills(spec: SourceSpec, result: MigrationResult): void {
  for (const path of spec.skills) {
    const name = diskName(basename(path));
    const target = join(builtinSkillsDirectory(), name);
    if (existsSync(target)) {
      result.skipped++;
      continue;
    }
    mkdirSync(dirname(target), { recursive: true });
    cpSync(path, target, { recursive: true });
    result.imported++;
  }
}

/** MCP：写进配置表；同名已存在就跳过。 */
async function migrateMcp(spec: SourceSpec, result: MigrationResult): Promise<void> {
  if (!spec.mcp) return;
  const text = readFileSync(spec.mcp.path, 'utf8');
  const servers = parseMcpConfig(text, spec.mcp.format);
  if (!servers.length) {
    result.skipped++;
    return;
  }
  const outcome = await importMcpServers(
    servers.map((server) => ({
      name: server.name.trim().slice(0, 60),
      command: server.command,
      args: server.args,
      env: server.env,
    })),
  );
  result.imported += outcome.imported.length;
  result.skipped += outcome.skipped.length;
  if (outcome.imported.length)
    result.warnings.push('MCP 服务器已写入配置，需要在「MCP」页确认能连上');
}

/** 会话：转 Markdown 文档落进资料页的「迁移的会话」文件夹。 */
function migrateSessions(spec: SourceSpec, result: MigrationResult): void {
  const documents: { name: string; content: string }[] = [];
  let total = 0;
  for (const path of spec.sessions) {
    // 单个文件与总量都设上限：rollout 文件能到几十 MB，一次全读会撑爆主进程。
    const size = statSync(path).size;
    if (size > MAX_SESSION_BYTES) {
      result.skipped++;
      continue;
    }
    if (total + size > MAX_SESSION_TOTAL_BYTES) {
      result.warnings.push('会话正文超过本次迁移的总量上限，后面的会话没有迁');
      break;
    }
    total += size;
    const parsed = parseSessionText(readFileSync(path, 'utf8'), sessionFormat(path));
    if (!parsed.messages.length) {
      result.skipped++;
      continue;
    }
    documents.push({
      name: `${spec.label} - ${diskName(sessionTitle(parsed, path))}.md`,
      content: sessionDocument(spec.label, parsed, path),
    });
  }
  if (!documents.length) return;
  importGeneratedDocuments(SESSION_FOLDER, documents);
  result.imported += documents.length;
}

/** 执行迁移：来源 × 类别各给一条结果。 */
export async function runMigration(input: {
  sources: string[];
  categories: MigrationCategory[];
}): Promise<MigrationResult[]> {
  const wanted = new Set(input.sources);
  const categories = new Set(input.categories);
  const results: MigrationResult[] = [];
  for (const spec of sourceSpecs()) {
    if (!wanted.has(spec.id)) continue;
    for (const category of CATEGORY_ORDER) {
      if (!categories.has(category)) continue;
      const result: MigrationResult = {
        sourceId: spec.id,
        sourceLabel: spec.label,
        category,
        imported: 0,
        skipped: 0,
        warnings: [],
      };
      try {
        if (category === 'instruction') migrateInstructions(spec, result);
        else if (category === 'skills') migrateSkills(spec, result);
        else if (category === 'mcp') await migrateMcp(spec, result);
        else migrateSessions(spec, result);
      } catch (error) {
        result.warnings.push(`导入失败：${error instanceof Error ? error.message : String(error)}`);
      }
      results.push(result);
    }
  }
  return results;
}

/** 类别展示名（设置页用）。 */
export const migrationCategoryLabels = CATEGORY_LABELS;
