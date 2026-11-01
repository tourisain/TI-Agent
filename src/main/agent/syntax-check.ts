/**
 * 语法预检：写入前先看这段代码能不能解析。
 *
 * 模型写出编译不过的代码，多半是括号没配平、引号没闭合这类低级错误。
 * 写入前发现并告诉模型，它能立刻改，而不是等用户编译报错才发现。
 *
 * **只在可靠的检查器上拦写入**：JSON（进程内解析）、JS（node --check，
 * ESM/CJS 都判得准）、Python（组件里的 python 编译）。TypeScript 与 JSX
 * 没有可靠检查器（Node 的类型剥离遇到 enum 就报错，JSX 也不认），只报告不拦 ——
 * 误拦一次合法写入比漏拦一次语法错误更糟。
 */
import { execFile } from 'node:child_process';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { loadPi } from './pi';
import { checkModulePaths, type ResolveResult } from './import-resolve';

const execute = promisify(execFile);

export interface SyntaxVerdict {
  /** 检查器是否可靠：可靠的结果才拿来拦写入。 */
  reliable: boolean;
  /** 语法错误描述（可靠且出错时才有）。 */
  message?: string;
}

const OK: SyntaxVerdict = { reliable: true };

/**
 * 检查结果缓存：同一份内容不重复查。
 *
 * 每次写入都起一个 node 子进程（十几毫秒到几百毫秒），模型改同一个文件来回几次就白花好几倍时间。
 */
const verdictCache = new Map<string, SyntaxVerdict>();
const VERDICT_CACHE_LIMIT = 200;

/** JSON：进程内解析，最可靠也最快。 */
function checkJson(content: string): SyntaxVerdict {
  try {
    JSON.parse(content);
    return OK;
  } catch (error) {
    return { reliable: true, message: `JSON 解析失败：${(error as Error).message}` };
  }
}

/** JS：node --check 用的是 Node 自己的解析器，ESM 与 CJS 都判得准。 */
async function checkNode(content: string, extension: string): Promise<SyntaxVerdict> {
  const dir = mkdtempSync(join(tmpdir(), 'ti-syntax-'));
  const file = join(dir, `check${extension}`);
  try {
    writeFileSync(file, content);
    await execute('node', ['--check', file], { timeout: 10_000, windowsHide: true });
    return OK;
  } catch (error) {
    const failure = error as { code?: string; stderr?: string };
    // 没有 node 可用：不是语法错误，只是查不了。
    if (failure.code === 'ENOENT') return { reliable: false };
    const detail = (failure.stderr ?? '').split('\n').find((line) => /Error/.test(line));
    return { reliable: true, message: `语法错误：${detail ?? (error as Error).message}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Python：用文档组件里的 python 编译一遍（组件没装就查不了）。 */
async function checkPython(content: string, python: string): Promise<SyntaxVerdict> {
  if (!existsSync(python)) return { reliable: false };
  const dir = mkdtempSync(join(tmpdir(), 'ti-syntax-'));
  const file = join(dir, 'check.py');
  try {
    writeFileSync(file, content);
    await execute(python, ['-m', 'py_compile', file], { timeout: 10_000, windowsHide: true });
    return OK;
  } catch (error) {
    const failure = error as { code?: string; stderr?: string };
    if (failure.code === 'ENOENT') return { reliable: false };
    const detail = (failure.stderr ?? '').split('\n').find((line) => /Error|error/.test(line));
    return { reliable: true, message: `语法错误：${detail ?? (error as Error).message}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * 检查一段代码的语法。
 * python 是文档组件里的解释器路径（组件没装时传空串即可）。
 */
export async function checkSyntax(
  path: string,
  content: string,
  python = '',
): Promise<SyntaxVerdict> {
  const extension = extname(path).toLowerCase();
  if (extension === '.json') return checkJson(content);
  if (['.js', '.mjs', '.cjs'].includes(extension)) return checkNode(content, extension);
  if (extension === '.py') return checkPython(content, python);
  // TypeScript / TSX / JSX 及其它语言：没有可靠检查器，只报告不拦。
  return { reliable: false };
}

/** 带缓存的语法检查：同一份内容只查一次。 */
export async function checkSyntaxCached(
  path: string,
  content: string,
  python = '',
): Promise<SyntaxVerdict> {
  const key = `${path}:${createHash('sha256').update(content).digest('hex')}`;
  const cached = verdictCache.get(key);
  if (cached) return cached;
  const verdict = await checkSyntax(path, content, python);
  if (verdictCache.size >= VERDICT_CACHE_LIMIT) verdictCache.clear();
  verdictCache.set(key, verdict);
  return verdict;
}

/** 写入前的完整预检：语法（可靠才拦）+ 模块路径（只报告）。 */
export interface PrecheckResult {
  /** 语法判定；可靠且带 message 时才拦写入。 */
  syntax: SyntaxVerdict;
  /** 解析不到的模块路径。 */
  paths: ResolveResult[];
}

/**
 * 写入前预检。
 *
 * 语法错误拦在写入之前（坏文件不落盘）；模块路径解析不到只报告 ——
 * 那可能是可选依赖或平台专有写法，误报就挡住合法写入了。
 */
export async function precheck(
  path: string,
  content: string,
  options: { python?: string; root?: string } = {},
): Promise<PrecheckResult> {
  const syntax = await checkSyntaxCached(path, content, options.python ?? '');
  // 路径解析按语言分流（JS 家族查相对路径与包名，Python 查包内相对导入）。
  const paths = options.root ? checkModulePaths(content, path, options.root) : [];
  return { syntax, paths };
}

/** 把路径解析问题拼成给模型看的一句话。 */
export function describePathProblems(problems: ResolveResult[]): string {
  return problems
    .map((problem) => {
      const suggestion = problem.suggestion ? `，最接近的是 ${problem.suggestion}` : '';
      return `${problem.reason}${suggestion}`;
    })
    .join('；');
}

/** 写文件用的守卫：可靠检查器报语法错就抛出去，模型会立刻看到并改。 */
export function guardWrite(
  write: (path: string, content: string) => Promise<void>,
  python = '',
): (path: string, content: string) => Promise<void> {
  return async (path, content) => {
    const verdict = await checkSyntaxCached(path, content, python);
    if (verdict.reliable && verdict.message)
      throw new Error(`语法有问题，未写入：${verdict.message}。请修正内容后重写。`);
    await write(path, content);
  };
}

/**
 * 宿主自带的 write / edit 工具：内核的默认实现（schema、输出、渲染都一样），
 * 只把写文件这一步换成带语法预检的版本。自定义工具按名字覆盖内置工具，
 * 所以模型看到的工具描述不变。
 *
 * 内核没有导出本地文件操作，这里照它的默认值实现（就两个 fs 调用）。
 */
export async function guardedWriteTools(options: {
  cwd: string;
  python?: string;
}): Promise<ToolDefinition[]> {
  const pi = await loadPi();
  const python = options.python ?? '';
  const write = guardWrite((path, content) => writeFile(path, content, 'utf-8'), python);
  const writeTool = pi.createWriteToolDefinition(options.cwd, {
    operations: {
      writeFile: write,
      mkdir: async (dir) => void (await mkdir(dir, { recursive: true })),
    },
  });
  const editTool = pi.createEditToolDefinition(options.cwd, {
    operations: {
      readFile: (path) => readFile(path),
      writeFile: write,
      access: async (path) => void (await access(path)),
    },
  });
  return [writeTool, editTool] as unknown as ToolDefinition[];
}
