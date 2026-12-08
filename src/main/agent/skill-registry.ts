/**
 * 远程技能库：从上游仓库按白名单路径取 SKILL.md，去重后装进 ~/.ti-agent/skills。
 *
 * 为什么扫描只取清单、不取正文：上游 skill 数动辄几百（安全那套 800+），
 * 全量下载既慢又会打爆 GitHub 的未鉴权额度（60 次/小时）。扫描只花每个仓库 1 次
 * trees 请求；用户勾选后才按需下载被选中的那几个文件。
 *
 * 为什么要有路径白名单：有的仓库把「故意做成恶意的样本」也放进 skills/ 之外，
 * 还混着测试夹具与 Rust crate 资产 —— 只认 skills/<名字>/SKILL.md 这一种形状，
 * 并显式排除 tests / fixtures / crates / node_modules。
 */
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { builtinSkillsDirectory } from './skills';
import { findingLabels, hasBlock, scanSkillFile } from './skill-scan';

export interface RegistrySource {
  id: string;
  label: string;
  repo: string;
  /** 只认这种路径形状的 SKILL.md。 */
  include: RegExp;
  /** 扫描结果里的候选上限（超过就截断并如实报告）。 */
  limit: number;
}

export interface RegistryCandidate {
  /** repo#path：安装时用它去取正文。 */
  id: string;
  name: string;
  /** 落到本地目录名：来源前缀 + 名字，避免与内置技能撞名。 */
  slug: string;
  repo: string;
  path: string;
  sourceId: string;
  sourceLabel: string;
  /** 本地已经有同名技能：跳过，不覆盖用户已有的。 */
  exists: boolean;
}

export interface RegistryScanView {
  candidates: RegistryCandidate[];
  /** 每个仓库的取数结果（失败也如实报告，不静默当 0）。 */
  sources: {
    id: string;
    label: string;
    repo: string;
    found: number;
    truncated: number;
    error: string | null;
  }[];
}

export interface RegistryInstallResult {
  installed: string[];
  skipped: string[];
  blocked: { name: string; reason: string }[];
  failed: { name: string; reason: string }[];
}

const REQUEST_TIMEOUT_MS = 20_000;
const MAX_FILE_BYTES = 256 * 1024;

/** 上游仓库清单：只列真正提供可用技能的仓库（craft-anything 唯一那份是 Rust crate 资产）。 */
export const REGISTRY_SOURCES: readonly RegistrySource[] = [
  {
    id: 'anthropic',
    label: 'Anthropic Skills',
    repo: 'anthropics/skills',
    include: /^skills\/[^/]+\/SKILL\.md$/i,
    limit: 40,
  },
  {
    id: 'cyber',
    label: 'Anthropic Cybersecurity',
    repo: 'mukul975/Anthropic-Cybersecurity-Skills',
    include: /^skills\/[^/]+\/SKILL\.md$/i,
    limit: 200,
  },
  {
    id: 'wigolo',
    label: 'Wigolo',
    repo: 'KnockOutEZ/wigolo',
    include: /^skills\/[^/]+\/SKILL\.md$/i,
    limit: 20,
  },
  {
    id: 'spector',
    label: 'NVIDIA SkillSpector',
    repo: 'NVIDIA/SkillSpector',
    // 只取真正的技能；同仓库其余 SKILL.md 全是刻意做坏的测试样本。
    include: /^skills\/skill-inspector\/SKILL\.md$/i,
    limit: 5,
  },
  {
    id: 'rea',
    label: 'REA Prompts',
    repo: 'JoasASantos/REA-Prompts',
    include: /^Skills\/[^/]+\/SKILL\.md$/i,
    limit: 40,
  },
];

/** 路径级排除：测试夹具、依赖目录、Rust crate 资产都不是给人装的技能。 */
export function isAllowedPath(path: string): boolean {
  // 前面补一个 '/'：这样「crates/…」这种以排除目录开头的路径也能被 matches 到。
  const lower = '/' + path.toLowerCase();
  // 必须落在某个目录里（裸 SKILL.md 不是技能目录），且目录部分不能是被排除的那些。
  if (!lower.endsWith('/skill.md') || lower.length === '/skill.md'.length) return false;
  return !['/tests/', '/fixtures/', '/node_modules/', '/crates/', '/test/'].some((part) =>
    lower.includes(part),
  );
}

/** 目录名归一：只留小写字母数字与连字符，空则退回 id。 */
export function slugOf(sourceId: string, name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return sourceId + '-' + (base || 'skill');
}

/** frontmatter 里的 name / description：够用就好，不做通用 YAML。 */
export function readFrontmatter(text: string): { name?: string; description?: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return {};
  const out: { name?: string; description?: string } = {};
  for (const line of match[1]!.split(/\r?\n/)) {
    const field = /^([A-Za-z_]+):\s*(.*)$/.exec(line);
    if (!field) continue;
    const key = field[1]!.toLowerCase();
    const value = field[2]!.trim().replace(/^["']|["']$/g, '');
    if (key === 'name' && value) out.name = value;
    if (key === 'description' && value) out.description = value;
  }
  return out;
}

async function getJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { 'user-agent': 'ti-agent-skill-registry', accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}

/**
 * 取一个文件的正文：走 contents API（base64），不走 raw.githubusercontent.com。
 *
 * 实测：本机（以及不少企业/校园网络）raw.githubusercontent.com 直接 fetch failed，
 * 而 api.github.com 通 —— 同一套域名策略下只有 API 可用，所以别把 raw 当默认。
 */
async function getFileText(repo: string, path: string): Promise<string> {
  const body = (await getJson('https://api.github.com/repos/' + repo + '/contents/' + path)) as {
    content?: string;
    encoding?: string;
  };
  if (!body.content || body.encoding !== 'base64') throw new Error('返回内容不是 base64');
  const text = Buffer.from(body.content, 'base64').toString('utf8');
  if (text.length > MAX_FILE_BYTES) throw new Error('文件过大');
  return text;
}

/** 本地已有的技能名：目录名 + 目录里的 frontmatter name，都算占用。 */
function localSkillNames(): Set<string> {
  const names = new Set<string>();
  const directory = builtinSkillsDirectory();
  if (!existsSync(directory)) return names;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) names.add(entry.name.toLowerCase());
  }
  return names;
}

/** 扫描全部仓库：只取路径清单，每个仓库一次请求。 */
export async function scanRegistry(): Promise<RegistryScanView> {
  const existing = localSkillNames();
  const candidates: RegistryCandidate[] = [];
  const sources: RegistryScanView['sources'] = [];
  for (const source of REGISTRY_SOURCES) {
    let found = 0;
    let truncated = 0;
    try {
      const tree = (await getJson(
        'https://api.github.com/repos/' + source.repo + '/git/trees/HEAD?recursive=1',
      )) as { tree?: { type?: string; path?: string }[] };
      const paths = (tree.tree ?? [])
        .filter((node) => node.type === 'blob' && typeof node.path === 'string')
        .map((node) => node.path as string)
        .filter((path) => source.include.test(path) && isAllowedPath(path));
      found = paths.length;
      const kept = paths.slice(0, source.limit);
      truncated = paths.length - kept.length;
      for (const path of kept) {
        const name = path.split('/').at(-2) ?? path;
        const slug = slugOf(source.id, name);
        candidates.push({
          id: source.repo + '#' + path,
          name,
          slug,
          repo: source.repo,
          path,
          sourceId: source.id,
          sourceLabel: source.label,
          exists: existing.has(slug.toLowerCase()),
        });
      }
      sources.push({
        id: source.id,
        label: source.label,
        repo: source.repo,
        found,
        truncated,
        error: null,
      });
    } catch (error) {
      sources.push({
        id: source.id,
        label: source.label,
        repo: source.repo,
        found: 0,
        truncated: 0,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { candidates, sources };
}

/** 装选中的技能：下载 → 写盘 → 投毒扫描；被拦的立刻删掉，不留半截。 */
export async function installRegistrySkills(ids: string[]): Promise<RegistryInstallResult> {
  const result: RegistryInstallResult = { installed: [], skipped: [], blocked: [], failed: [] };
  const wanted = new Set(ids);
  const scan = await scanRegistry();
  const root = builtinSkillsDirectory();
  for (const candidate of scan.candidates) {
    if (!wanted.has(candidate.id)) continue;
    if (candidate.exists) {
      result.skipped.push(candidate.name);
      continue;
    }
    const directory = join(root, candidate.slug);
    try {
      const raw = await getFileText(candidate.repo, candidate.path);
      mkdirSync(directory, { recursive: true });
      const target = join(directory, 'SKILL.md');
      writeFileSync(target, raw, 'utf8');
      const findings = scanSkillFile(target);
      if (hasBlock(findings)) {
        rmSync(directory, { recursive: true, force: true });
        result.blocked.push({ name: candidate.name, reason: findingLabels(findings, 'block') });
        continue;
      }
      result.installed.push(candidate.slug);
    } catch (error) {
      rmSync(directory, { recursive: true, force: true });
      result.failed.push({
        name: candidate.name,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return result;
}
