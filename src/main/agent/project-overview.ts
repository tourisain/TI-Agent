/**
 * 项目文件概览：给模型一张仓库地图。
 *
 * 目的：跨文件分析要先知道「仓库里有什么、在哪个文件」，否则模型只能一轮轮 grep 试探，
 * 每次试探都是一轮对话往返。这里直接把仓库读一遍、抽出类/函数/顶层定义，
 * 产出一份「哪个文件里有什么」的清单放进提示词的**动态节**。
 *
 * 数据来自仓库索引（`repo-index.ts`）：索引落盘并按 mtime 增量更新，
 * 第二次开同一个项目直接读缓存，冷启动几乎为零。
 *
 * 放在动态节而不是 addendum：仓库内容随项目变，进了缓存前缀就等于每轮重建缓存。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { repoIndexCacheDirectory } from '../cache-dir';
import { INDEX_BUDGET_MS, repoIndex, type RepoIndex } from './repo-index';

/** 输出的字符预算（约 750 token）：再多就挤占对话上下文。 */
const OUTPUT_BUDGET = 3000;

/**
 * 地图缓存的有效期。
 *
 * 建一次地图要 spawn 一次 git 列清单再 stat 一遍源文件（实测 205 ms），
 * 而「同一个仓库连着开几个会话」是常态：切模型、/reload、每个子代理各建一次。
 * 5 分钟内源文件大变的情形很少，而地图只是导览 —— 旧一点只是少列几个新文件，
 * 不会给出错的位置。
 */
const OVERVIEW_TTL_MS = 5 * 60_000;

function overviewCachePath(root: string): string {
  const key = createHash('sha256').update(root).digest('hex').slice(0, 16);
  return join(repoIndexCacheDirectory(), `${key}.overview.json`);
}

interface OverviewCache {
  root: string;
  at: number;
  text: string;
  sources: number;
}

function readOverviewCache(root: string): { text: string; sources: number } | null {
  try {
    const parsed = JSON.parse(readFileSync(overviewCachePath(root), 'utf8')) as OverviewCache;
    if (parsed.root !== root || Date.now() - parsed.at > OVERVIEW_TTL_MS) return null;
    return { text: parsed.text, sources: parsed.sources };
  } catch {
    // 缓存坏了就当没有。
    return null;
  }
}

function writeOverviewCache(root: string, text: string, sources: number): void {
  try {
    const value: OverviewCache = { root, at: Date.now(), text, sources };
    writeFileSync(overviewCachePath(root), JSON.stringify(value), 'utf8');
  } catch {
    // 写不进去不影响这一轮：下次重建而已。
  }
}

/**
 * 项目的工具链版本：模型写代码要跟着项目实际用的版本走
 * （TypeScript 7 与 5 的语法不同、Python 3.12 与 3.9 的写法也不同）。
 * 只认几个明确的标记文件，认不出就不说 —— 猜版本比不猜更坏。
 */
async function toolchainVersions(cwd: string): Promise<string[]> {
  // 直接看目录里有没有这几个标记文件：比先列一遍仓库清单便宜得多
  // （列清单要 spawn 一次 git，实测 160–290 ms）。
  const has = (name: string) => existsSync(join(cwd, name));
  const read = async (name: string) => {
    try {
      return await readFile(join(cwd, name), 'utf8');
    } catch {
      return '';
    }
  };
  const versions: string[] = [];
  if (has('package.json')) {
    try {
      const manifest = JSON.parse(await read('package.json')) as {
        engines?: { node?: string };
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const deps = { ...manifest.dependencies, ...manifest.devDependencies };
      const parts = [
        manifest.engines?.node ? `Node ${manifest.engines.node}` : '',
        deps.typescript ? `TypeScript ${deps.typescript}` : '',
        deps.react ? `React ${deps.react}` : '',
        deps.vue ? `Vue ${deps.vue}` : '',
        deps['electron'] ? `Electron ${deps['electron']}` : '',
      ].filter(Boolean);
      if (parts.length) versions.push(parts.join('、'));
    } catch {
      // package.json 读不了就不报版本。
    }
  }
  for (const marker of ['.nvmrc', '.node-version']) {
    if (!has(marker)) continue;
    const value = (await read(marker)).trim().split('\n')[0]?.trim();
    if (value) versions.push(`Node ${value.replace(/^v/, '')}`);
  }
  if (has('go.mod')) {
    const match = /^go\s+(\S+)/m.exec(await read('go.mod'));
    if (match) versions.push(`Go ${match[1]}`);
  }
  if (has('Cargo.toml')) {
    const match = /^edition\s*=\s*"([^"]+)"/m.exec(await read('Cargo.toml'));
    if (match) versions.push(`Rust edition ${match[1]}`);
  }
  if (has('pyproject.toml')) {
    const match = /requires-python\s*=\s*"([^"]+)"/.exec(await read('pyproject.toml'));
    if (match) versions.push(`Python ${match[1]}`);
  }
  return versions;
}

/**
 * 开会话时用的仓库地图：拿不到就当没有，绝不让会话开不起来。
 * 不是 git 仓库、没装 git/rg、目录不存在 —— 一律返回空串。
 *
 * 超大仓库走「部分可用 + 明说」：索引有时间预算，超时就用已扫到的部分，
 * 并在地图里说明只覆盖了一部分，不假装是全量。
 */
export async function projectOverview(cwd: string): Promise<{ text: string; sources: number }> {
  const cached = readOverviewCache(cwd);
  if (cached) return cached;
  try {
    // 不给文件清单：repoIndex 自己走 cachedFilePaths（5 秒 TTL）。
    // 之前这里裸调 projectFileList，等于每次开会话都 spawn 一次 git ls-files。
    const index = await repoIndex(cwd, undefined, { deadline: Date.now() + INDEX_BUDGET_MS });
    const versions = await toolchainVersions(cwd);
    const text = renderOverview(index, versions, index.warning);
    // 索引里一个源文件都没有（空目录、纯文档）：search_code 无从查起，别把它挂给模型。
    const sources = Object.keys(index.files).length;
    writeOverviewCache(cwd, text, sources);
    return { text, sources };
  } catch {
    return { text: '', sources: 0 };
  }
}

/** 把索引渲染成仓库地图：每个有符号的文件一行，路径 + 符号名。 */
export function renderOverview(
  index: RepoIndex,
  versions: string[] = [],
  incomplete?: string,
): string {
  const entries = Object.entries(index.files).filter(([, entry]) => entry.symbols.length > 0);
  if (entries.length === 0) return '';
  const lines: string[] = [];
  let used = 0;
  for (const [file, entry] of entries) {
    const line = `${file}：${entry.symbols.join('、')}`;
    if (used + line.length > OUTPUT_BUDGET) break;
    lines.push(line);
    used += line.length + 1;
  }
  if (lines.length === 0) return '';
  return [
    ...(versions.length ? [`项目技术栈：${versions.join('；')}。写代码要按这些版本。`] : []),
    ...(incomplete ? [`注意：${incomplete}，下面的清单只是部分内容。`] : []),
    `项目文件概览（仓库共 ${Object.keys(index.files).length} 个源文件，以下有符号的文件）：`,
    ...lines,
    '需要看具体实现时用 search_code 找符号，再用 read 工具读对应文件。',
  ].join('\n');
}
