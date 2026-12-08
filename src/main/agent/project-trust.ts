/**
 * 目录信任（参照 VS Code Workspace Trust 与 git 的 safe.directory）。
 *
 * 项目里的规则（AGENTS.md / CLAUDE.md）、技能（.pi/skills、.agents/skills、.agent/skills）、
 * 命令与扩展（.pi/extensions、.pi/prompts、.pi/mcp.json、.pi/settings.json）在打开会话时
 * 会被自动加载 —— 克隆一个陌生仓库就等于让它往提示词里写指令、让扩展在应用里执行代码。
 * 有这类资源就先问一句，未点头期间一律按不可信加载。
 *
 * 决定存在 userData/trusted-projects.json（目录 → 布尔，按最接近的祖先生效，与 git 的
 * safe.directory 同一个语义）。不直接复用 Pi 的 trust.json：会话快照是同步路径，
 * 而 Pi 是纯 ESM，只能异步 import。下面的资源清单与 Pi 的
 * TRUST_REQUIRING_PROJECT_CONFIG_RESOURCES 同源，改一处要同时改另一处。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { app } from 'electron';
import type { ProjectTrustView } from '../../shared/workspace';

/** Pi 在 `.pi` 下会自动加载、因而需要信任的项目配置。 */
const TRUST_REQUIRING = ['settings.json', 'mcp.json', 'extensions', 'skills', 'prompts', 'themes'];

/** 项目里的上下文文件：Pi 不按信任过滤它们，由 filterProjectContextFiles 自己拦。 */
const CONTEXT_FILES = ['AGENTS.md', 'AGENTS.MD', 'CLAUDE.md', 'CLAUDE.MD'];

/** 项目里需要信任、但 Pi 不认的目录（TI Agent 自己补的技能目录）。 */
const EXTRA_SKILL_DIRS = [['.agent', 'skills']] as const;

let cache: Map<string, boolean> | null = null;

function trustFile(): string {
  return join(app.getPath('userData'), 'trusted-projects.json');
}

/** Windows 路径大小写不敏感：键统一小写，避免同一个目录两条记录。 */
function normalize(path: string): string {
  const full = resolve(path);
  return /^[a-z]:[\\/]|^\\\\/i.test(full) ? full.toLowerCase() : full;
}

/** path 在 root 之下（含 root 本身）。两侧都要先 normalize。 */
function within(root: string, path: string): boolean {
  const base = root.replace(/[\\/]+$/, '');
  return path === base || path.startsWith(`${base}\\`) || path.startsWith(`${base}/`);
}

function decisions(): Map<string, boolean> {
  if (cache) return cache;
  const map = new Map<string, boolean>();
  try {
    const data = JSON.parse(readFileSync(trustFile(), 'utf8')) as Record<string, unknown>;
    for (const [path, value] of Object.entries(data))
      if (typeof value === 'boolean') map.set(normalize(path), value);
  } catch {
    // 没决定过，或文件坏了：从空表开始，等于谁都没决定 —— 宁可多问一次，不默认放行。
  }
  cache = map;
  return map;
}

/** 最近祖先的决定；没有返回 null。 */
function decisionFor(cwd: string): boolean | null {
  const map = decisions();
  for (let dir = normalize(cwd); ; dir = dirname(dir)) {
    const hit = map.get(dir);
    if (hit !== undefined) return hit;
    if (dirname(dir) === dir) return null;
  }
}

/** 资源探测要遍历祖先目录，而会话快照每次 publish 都会问一次：按目录记下结果。
 *  shortcut: 缓存到进程结束；之后新加 AGENTS.md 要重启应用才会提示。 */
const resourceCache = new Map<string, boolean>();

/**
 * 项目里有没有会被自动加载的东西。
 *
 * 没有就别打扰：这类目录（普通文件夹、随聊的私有目录）照样按可信处理，行为与过去一致。
 */
export function hasProjectResources(cwd: string): boolean {
  const key = normalize(cwd);
  const cached = resourceCache.get(key);
  if (cached !== undefined) return cached;
  const value = detectProjectResources(cwd);
  if (resourceCache.size >= 500) resourceCache.clear();
  resourceCache.set(key, value);
  return value;
}

function detectProjectResources(cwd: string): boolean {
  const config = join(cwd, '.pi');
  if (TRUST_REQUIRING.some((name) => existsSync(join(config, name)))) return true;
  if (CONTEXT_FILES.some((name) => existsSync(join(cwd, name)))) return true;
  if (EXTRA_SKILL_DIRS.some((parts) => existsSync(join(cwd, ...parts)))) return true;
  // Pi 还会向上找 .agents/skills（用户自己的 ~/.agents/skills 例外，那是可信的用户资源）。
  const homeSkills = normalize(join(app.getPath('home'), '.agents', 'skills'));
  for (let dir = normalize(cwd); ; dir = dirname(dir)) {
    const skills = normalize(join(dir, '.agents', 'skills'));
    if (skills !== homeSkills && existsSync(skills)) return true;
    if (dirname(dir) === dir) return false;
  }
}

/** 当前目录的信任状态：有决定按决定，没有决定时有资源就等用户点头。 */
export function projectTrust(cwd: string): ProjectTrustView {
  const decision = decisionFor(cwd);
  const needsDecision = decision === null && hasProjectResources(cwd);
  return { path: cwd, trusted: decision ?? !needsDecision, needsDecision };
}

/** 记下用户的决定；按最接近的祖先生效，所以子目录项目不用再问一遍。 */
export function setProjectTrust(cwd: string, trusted: boolean): ProjectTrustView {
  const map = decisions();
  map.set(normalize(cwd), trusted);
  const data: Record<string, boolean> = {};
  for (const key of [...map.keys()].sort()) data[key] = map.get(key)!;
  try {
    mkdirSync(dirname(trustFile()), { recursive: true });
    writeFileSync(trustFile(), `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  } catch (error) {
    // 写不进去只意味着下次还得再问一次：不抛，免得把会话打开也一起弄失败。
    console.error('[trust] 保存目录信任失败', error);
  }
  return projectTrust(cwd);
}

/**
 * 不受信时去掉项目自己的上下文文件。
 *
 * Pi 的 loadProjectContextFiles 不看信任：cwd 与祖先目录的 AGENTS.md/CLAUDE.md 一律读。
 * 这里只拦「这个项目自己的」——项目之外的祖先文件（用户家目录那类）与 agentDir 的全局文件照旧保留。
 */
export function filterProjectContextFiles<T extends { path: string }>(
  files: T[],
  cwd: string,
  trusted: boolean,
): T[] {
  if (trusted) return files;
  const root = normalize(cwd);
  return files.filter((file) => !within(root, normalize(file.path)));
}
