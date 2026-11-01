/**
 * 模块路径解析：写入前发现 import 指向了不存在的文件或包。
 *
 * 只报不改：预检告诉模型「这个路径解析不到，最接近的是 X」，模型下一轮自己改 ——
 * 比程序替它猜着改更稳（模型知道自己的意图）。
 *
 * 覆盖三类：
 * - 相对路径（./x、../x）：按常见扩展名与 index 文件试解析，解析不到就给同目录下最接近的文件名。
 * - 包名：向上找 node_modules，再看 tsconfig 的 paths/baseUrl，最后看 pnpm workspace。
 * - 解析不了的（平台专有、可选依赖）只报告不拦：误报一次就挡住合法写入，比漏报更糟。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';

/** 相对路径的候选后缀：按这个顺序试，找到第一个存在的文件。 */
const SUFFIXES = [
  '',
  '.ts',
  '.tsx',
  '.d.ts',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
];
const INDEX_SUFFIXES = [
  '/index.ts',
  '/index.tsx',
  '/index.js',
  '/index.jsx',
  '/index.mjs',
  '/index.cjs',
  '/index.json',
];

/** import / require / 动态 import 里的模块说明符。 */
const SPECIFIER_PATTERNS = [
  /\bfrom\s*['"]([^'"]+)['"]/g,
  /\bimport\s*['"]([^'"]+)['"]/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
];

export interface ResolveResult {
  ok: boolean;
  /** 解析不到时的说明。 */
  reason?: string;
  /** 最接近的候选（写成可以直接替换的说明符）。 */
  suggestion?: string;
}

/** 取出一段代码里引用的模块说明符（去重）。 */
export function importSpecifiers(content: string): string[] {
  const found = new Set<string>();
  for (const pattern of SPECIFIER_PATTERNS) {
    for (const match of content.matchAll(pattern)) {
      const value = match[1];
      // 跳过 node: 内置模块与模板字符串拼出来的路径。
      if (value && !value.startsWith('node:') && !value.includes('${')) found.add(value);
    }
  }
  return [...found];
}

/** 文件是否存在（目录不算）。 */
function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** 两个文件名的编辑距离（只算替换与增删，够用来找「差一个字母」的笔误）。 */
function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 99;
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let last = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const keep = row[j]!;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, last + cost);
      last = keep;
    }
  }
  return row[b.length]!;
}

/**
 * 同目录下最接近的文件名（大小写笔误优先，其次差一两个字母）。
 *
 * stripExtension 用于 Python：模块名不带 .py，比较时要去掉扩展名。
 */
function nearestFile(directory: string, target: string, stripExtension = false): string | null {
  let names: string[];
  try {
    names = readdirSync(directory);
  } catch {
    return null;
  }
  const wanted = (
    stripExtension ? basename(target, extname(target)) : basename(target)
  ).toLowerCase();
  let best: { name: string; distance: number } | null = null;
  for (const name of names) {
    if (!isFile(join(directory, name))) continue;
    const candidate = (stripExtension ? name.replace(/\.[^.]+$/, '') : name).toLowerCase();
    const distance = candidate === wanted ? 0 : editDistance(candidate, wanted);
    if (distance > 2) continue;
    if (!best || distance < best.distance) best = { name, distance };
  }
  return best?.name ?? null;
}

/** 相对路径解析：试常见后缀与 index 文件，再给最接近的候选。 */
export function resolveRelative(specifier: string, fromFile: string): ResolveResult {
  const directory = dirname(fromFile);
  const base = resolve(directory, specifier);
  for (const suffix of SUFFIXES) if (isFile(base + suffix)) return { ok: true };
  for (const suffix of INDEX_SUFFIXES) if (isFile(base + suffix)) return { ok: true };
  const nearest = nearestFile(directory, base);
  return {
    ok: false,
    reason: `文件不存在（${specifier}）`,
    suggestion: nearest ? `./${nearest}` : undefined,
  };
}

/** tsconfig 的 paths 别名（读最近的 tsconfig.json）。 */
function tsconfigAliases(
  root: string,
): { baseUrl: string; paths: Record<string, string[]> } | null {
  let directory = root;
  for (let depth = 0; depth < 12; depth += 1) {
    const file = join(directory, 'tsconfig.json');
    if (existsSync(file)) {
      try {
        const text = readFileSync(file, 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/(^|\s)\/\/.*$/gm, '');
        const parsed = JSON.parse(text) as {
          compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> };
        };
        const options = parsed.compilerOptions;
        if (options?.paths)
          return { baseUrl: join(directory, options.baseUrl ?? '.'), paths: options.paths };
      } catch {
        return null;
      }
      return null;
    }
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return null;
}

/** pnpm workspace 里的包：包名 → 目录（读各包的 package.json 的 name）。 */
function workspacePackages(root: string): Map<string, string> {
  const result = new Map<string, string>();
  const file = join(root, 'pnpm-workspace.yaml');
  if (!existsSync(file)) return result;
  let inPackages = false;
  const patterns: string[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (/^packages\s*:/.test(line)) {
      inPackages = true;
      continue;
    }
    if (!inPackages) continue;
    const item = /^\s*-\s*['"]?([^'"\n]+)['"]?\s*$/.exec(line);
    if (item) patterns.push(item[1]!.trim());
    else if (line.trim() && !line.trim().startsWith('-')) break;
  }
  for (const pattern of patterns) {
    // 只认目录通配（packages/*）：workspace 的包都在这些目录里。
    if (!pattern.endsWith('/*')) continue;
    const base = join(root, pattern.slice(0, -2));
    if (!existsSync(base)) continue;
    let entries: string[];
    try {
      entries = readdirSync(base);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const manifest = join(base, entry, 'package.json');
      if (!existsSync(manifest)) continue;
      try {
        const name = (JSON.parse(readFileSync(manifest, 'utf8')) as { name?: string }).name;
        if (name) result.set(name, join(base, entry));
      } catch {
        // package.json 坏了就当这个包没登记。
      }
    }
  }
  return result;
}

/** 包名解析：node_modules → tsconfig paths → pnpm workspace。 */
export function resolvePackage(specifier: string, fromFile: string, root: string): ResolveResult {
  const name = specifier.startsWith('@')
    ? specifier.split('/').slice(0, 2).join('/')
    : specifier.split('/')[0]!;

  // node_modules：从文件所在目录逐级向上找。
  let directory = dirname(fromFile);
  for (let depth = 0; depth < 24; depth += 1) {
    const target = join(directory, 'node_modules', name);
    if (existsSync(target)) return { ok: true };
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }

  // tsconfig 的 paths 别名。
  const aliases = tsconfigAliases(root);
  if (aliases) {
    for (const [pattern, targets] of Object.entries(aliases.paths)) {
      const matched = matchAlias(pattern, specifier);
      if (!matched) continue;
      for (const target of targets) {
        const candidate = resolve(aliases.baseUrl, target.replace('*', matched));
        for (const suffix of SUFFIXES) if (isFile(candidate + suffix)) return { ok: true };
      }
    }
  }

  // pnpm workspace 里的包。
  const workspace = workspacePackages(root);
  if (workspace.has(name)) return { ok: true };

  return {
    ok: false,
    reason: `找不到包 ${name}（既不在 node_modules，也不匹配 tsconfig paths 与 workspace）`,
  };
}

/** 别名模式匹配（只支持一段 * 通配）。 */
function matchAlias(pattern: string, specifier: string): string | null {
  const star = pattern.indexOf('*');
  if (star < 0) return pattern === specifier ? '' : null;
  const prefix = pattern.slice(0, star);
  const suffix = pattern.slice(star + 1);
  if (!specifier.startsWith(prefix) || !specifier.endsWith(suffix)) return null;
  return specifier.slice(prefix.length, specifier.length - suffix.length);
}

/**
 * 检查一段代码里的模块路径能不能解析到具体文件。
 *
 * @param content 代码内容
 * @param fromFile 写向哪个文件（相对路径以它的目录为基准）
 * @param root 项目根目录
 */
export function checkModulePaths(content: string, fromFile: string, root: string): ResolveResult[] {
  const problems: ResolveResult[] = [];
  if (extname(fromFile).toLowerCase() === '.py') {
    // Python 只查包内相对导入：绝对导入多半是标准库或第三方，判不准就别乱报。
    for (const specifier of pythonRelativeImports(content)) {
      const result = resolvePythonRelative(specifier, fromFile);
      if (result.ok) continue;
      problems.push({ ...result, reason: `${specifier.text}：${result.reason}` });
    }
    return problems;
  }
  for (const specifier of importSpecifiers(content)) {
    const result = specifier.startsWith('.')
      ? resolveRelative(specifier, fromFile)
      : resolvePackage(specifier, fromFile, root);
    if (result.ok) continue;
    problems.push({ ...result, reason: `${specifier}：${result.reason}` });
  }
  return problems;
}

/** Python 的包内相对导入：from .x import y、from ..pkg import y。 */
export interface PythonRelativeImport {
  /** 点的个数：1 表示当前包，2 表示上一级。 */
  level: number;
  /** 点后面的模块路径（可为空）。 */
  module: string;
  /** 原文，写进报错信息里。 */
  text: string;
}

const PYTHON_RELATIVE = /^\s*from\s+(\.+)([\w.]*)\s+import\s+/gm;

/** 取出代码里的包内相对导入。 */
export function pythonRelativeImports(content: string): PythonRelativeImport[] {
  const found: PythonRelativeImport[] = [];
  for (const match of content.matchAll(PYTHON_RELATIVE)) {
    const dots = match[1] ?? '';
    const module = match[2] ?? '';
    found.push({ level: dots.length, module, text: `from ${dots}${module} import` });
  }
  return found;
}

/**
 * 解析包内相对导入。
 *
 * `from .x import y` 指的是**当前包**里的 x：当前文件在 pkg/sub/mod.py 时，
 * 它的包是 pkg.sub，所以 .x 落在 pkg/sub/x.py。
 */
export function resolvePythonRelative(
  specifier: PythonRelativeImport,
  fromFile: string,
): ResolveResult {
  let directory = dirname(fromFile);
  // 每一层点往上退一层目录（从文件所在目录起，第一层是它自己所在的包）。
  for (let level = 1; level < specifier.level; level += 1) directory = dirname(directory);
  const base = specifier.module ? join(directory, ...specifier.module.split('.')) : directory;
  if (isFile(`${base}.py`)) return { ok: true };
  if (isFile(join(base, '__init__.py'))) return { ok: true };
  const nearest = nearestFile(directory, base, true);
  return {
    ok: false,
    reason: `模块不存在（${specifier.text}）`,
    suggestion: nearest ? `./${nearest}` : undefined,
  };
}
