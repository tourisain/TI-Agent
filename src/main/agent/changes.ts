// 轮次审阅记录工作目录的前后状态，不依赖工具名称，也不把历史 diff 重新对当前文件计算。
import { app } from 'electron';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { gzip, gunzip } from 'node:zlib';
import { diffStatOf } from '../../shared/diff';
import { buildUnifiedPatch } from './patch';
import type {
  FileChangeDetail,
  FileChangeSummary,
  TurnChanges,
  UncommittedChanges,
} from '../../shared/chat';

const execute = promisify(execFile);
const compress = promisify(gzip);
const decompress = promisify(gunzip);
// 覆盖普通项目，限制单轮内存与主进程工作量；超限必须在接口中标记，不截断后假装完整。
const FILE_LIMIT = 10_000;
const HASH_BYTE_LIMIT = 16 * 1024 * 1024;
const TEXT_BYTE_LIMIT = 1024 * 1024;
const TEXT_BUDGET = 16 * 1024 * 1024;
/** 目录快照的并发批大小：串行读盘在大仓库上是分钟级。 */
const SNAPSHOT_BATCH = 16;
/** 不纳入项目文件清单的目录名（构建产物、依赖与缓存）。索引也套这一份。 */
export const excluded = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  '.cache',
  '.next',
  '.nuxt',
  '.tools',
  '.build',
  'dist',
  'out',
  'target',
  'coverage',
]);

interface FileState {
  bytes: number;
  fingerprint: string;
  mode: number;
  text: string | null;
  note: string | null;
  /** 修改时间（毫秒取整）与大小：下一轮用它判断文件有没有变，省掉重读重算哈希。 */
  mtime?: number;
  size?: number;
}

export interface DirectorySnapshot {
  files: Record<string, FileState>;
  /** 无法读取的路径不能被误判为删除。 */
  unreadable: string[];
  warnings: string[];
  /**
   * git 仓库的轮前基线：只记「有改动的文件」，其余文件按 git 的版本算没变。
   * 没有这一项就是非 git 目录，走整目录快照。
   */
  git?: GitBaseline;
}

/** git 仓库的轮前基线。 */
export interface GitBaseline {
  /** 仓库根。 */
  root: string;
  /** 轮前的 HEAD：拿它取「轮前的内容」，用户中途提交也不受影响。 */
  head: string | null;
}

interface SavedChange {
  path: string;
  before: FileState | null;
  after: FileState | null;
}

interface SavedTurn extends Omit<TurnChanges, 'files'> {
  files: SavedChange[];
}

const slash = (path: string) => path.replaceAll('\\', '/');
const included = (path: string) => !path.split('/').some((part) => excluded.has(part));
const inside = (root: string, path: string) => {
  const part = relative(root, path);
  return (
    part !== '..' &&
    !part.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) &&
    !isAbsolute(part)
  );
};
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function command(cwd: string, executable: string, args: string[]) {
  return (
    await execute(executable, args, {
      cwd,
      encoding: 'buffer',
      timeout: 15_000,
      // 超大仓库的文件清单动辄几十 MB：上限放宽到 64 MB，别让大仓库直接失败成空清单。
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' },
    })
  ).stdout;
}

/**
 * 单条 git 命令的上限（毫秒）。
 *
 * 3 秒：扫工作树的命令（status / diff / ls-files）在大仓库上要 stat 整棵树，
 * 慢的时候还会等索引锁。等下去只会把一整轮对话卡住 —— 超时就按「没有变更」
 * 处理，并留一句说明。
 */
export const GIT_TIMEOUT_MS = 3_000;

/** git 命令的结果：失败时带上原因，并说清是不是超时。 */
interface GitResult {
  ok: boolean;
  out: string;
  timeout: boolean;
  reason: string;
}

/** 跑一条 git 命令：超时与出错都如实带回来，不抛异常（兜底由调用方决定）。 */
async function git(cwd: string, args: string[]): Promise<GitResult> {
  try {
    const { stdout } = await execute('git', args, {
      cwd,
      encoding: 'utf8',
      timeout: GIT_TIMEOUT_MS,
      // 超大仓库的文件清单动辄几十 MB：上限放宽到 64 MB，别让大仓库直接失败成空清单。
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' },
    });
    return { ok: true, out: String(stdout), timeout: false, reason: '' };
  } catch (error) {
    const failure = error as { stderr?: Buffer | string; message?: string };
    const stderr = String(failure.stderr ?? '').trim();
    const timeout = isGitTimeout(error);
    return {
      ok: false,
      out: '',
      timeout,
      reason: timeout
        ? `git ${args[0]} 超时（${GIT_TIMEOUT_MS / 1000} 秒）`
        : stderr || failure.message || String(error),
    };
  }
}

/** git 命令是不是超时了（execFile 超时会给错误带上 killed）。 */
export function isGitTimeout(error: unknown): boolean {
  return (error as { killed?: boolean } | null)?.killed === true;
}

/** 取一个 blob 的原始字节（二进制文件不能按 utf8 解）。 */
async function gitBlob(cwd: string, spec: string): Promise<Buffer | null> {
  try {
    const { stdout } = await execute('git', ['cat-file', 'blob', spec], {
      cwd,
      encoding: 'buffer',
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' },
    });
    return stdout as Buffer;
  } catch {
    return null;
  }
}

/**
 * 仓库根目录的进程内记忆。
 *
 * `git rev-parse --show-toplevel` 一次 spawn 要几十毫秒，而同一个 cwd 的仓库根
 * 不会变 —— 记下来，别每回都问 git。
 */
const repoRoots = new Map<string, { root: string | null; missing: boolean; failed: boolean }>();

async function resolveRepository(
  cwd: string,
): Promise<{ root: string | null; missing: boolean; failed: boolean }> {
  await realpath(cwd);
  const result = await git(cwd, ['rev-parse', '--show-toplevel']);
  if (result.ok) return { root: result.out.trim(), missing: false, failed: false };
  // git 没装：明确知道「这里没有 git」，与「不是仓库」分开。
  if (/ENOENT|not recognized/i.test(result.reason))
    return { root: null, missing: true, failed: false };
  // 只将 Git 明确报告的非仓库视为隐藏入口，权限等错误继续上报。
  if (result.reason.includes('not a git repository'))
    return { root: null, missing: false, failed: false };
  // 超时这类不确定的情况不当成「不是仓库」：否则这一轮会退回全量扫盘。
  return { root: null, missing: false, failed: true };
}

async function repository(
  cwd: string,
): Promise<{ root: string | null; missing: boolean; failed: boolean }> {
  const cached = repoRoots.get(cwd);
  if (cached) return cached;
  const result = await resolveRepository(cwd);
  // 不确定的结果不缓存：下一轮还要再问一次 git。
  if (!result.failed) repoRoots.set(cwd, result);
  return result;
}

/** 仓库文件清单（相对路径）：git ls-files 优先（天然遵守 .gitignore），否则用 rg 兜底。 */
export async function projectFilePaths(cwd: string): Promise<string[]> {
  return (await projectFileList(cwd)).paths;
}

/** 清单文件数上限：超出只取一部分，并把「不完整」如实报出去，不假装是全量。 */
export const PROJECT_FILE_LIMIT = 20_000;

export interface ProjectFileList {
  paths: string[];
  /** 清单是否完整：false 表示命令失败或超限，只有部分结果。 */
  complete: boolean;
  /** 不完整的原因，直接给人看。 */
  reason?: string;
}

/**
 * 仓库文件清单（相对路径）与其完整性。
 *
 * git ls-files 优先（天然遵守 .gitignore），失败时退回 rg 兜底 —— 两条路都失败才叫失败，
 * 不能让大仓库因为一条命令超时就变成「空仓库」。
 *
 * 清单每次都重新列：变更检测靠它比对，旧的清单会把刚写的文件当成没发生。
 */
export async function projectFileList(
  cwd: string,
  limit = PROJECT_FILE_LIMIT,
): Promise<ProjectFileList> {
  const repo = await repository(cwd);
  const failures: string[] = [];
  if (repo.root) {
    const listed = await git(cwd, [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      '.',
    ]);
    if (listed.ok) return limited(listed.out.split('\0').filter(Boolean), 'git ls-files', limit);
    failures.push(`git ls-files：${listed.reason}`);
  }
  try {
    const args = ['--files', '--hidden', '--no-require-git', '-0'];
    for (const name of excluded) args.push('-g', `!${name}`);
    const paths = (await command(cwd, 'rg', [...args, '--', '.']))
      .toString('utf8')
      .split('\0')
      .filter(Boolean);
    return limited(paths, 'rg --files', limit);
  } catch (error) {
    if ((error as { code?: number }).code === 1 && !(error as { stderr?: Buffer }).stderr?.length)
      return { paths: [], complete: true };
    failures.push(`rg --files：${errorText(error)}`);
    throw new Error(failures.join('；'));
  }
}

/** 文件数超限时截断，并如实说明少了什么。 */
function limited(paths: string[], source: string, limit: number): ProjectFileList {
  if (paths.length <= limit) return { paths, complete: true };
  return {
    paths: paths.slice(0, limit),
    complete: false,
    reason: `仓库文件超过 ${limit.toLocaleString('en-US')} 个（${source}），只列出了前一部分`,
  };
}

function stateOf(bytes: Buffer, budget: { remaining: number }): FileState {
  const state: FileState = {
    bytes: bytes.length,
    fingerprint: createHash('sha256').update(bytes).digest('hex'),
    mode: 0,
    text: null,
    note: null,
  };
  if (bytes.length > TEXT_BYTE_LIMIT) state.note = '文件超过 1 MiB，只提供变更标记';
  else {
    try {
      if (bytes.includes(0)) throw new Error('binary');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (budget.remaining < bytes.length) state.note = '本次文本快照超过 16 MiB 预算';
      else {
        state.text = text;
        budget.remaining -= bytes.length;
      }
    } catch {
      state.note = '二进制或非 UTF-8 文件，不提供文本 diff';
    }
  }
  return state;
}

async function diskState(
  cwd: string,
  path: string,
  budget: { remaining: number },
): Promise<FileState | null> {
  const target = resolve(cwd, path);
  if (!inside(cwd, target)) throw new Error('路径超出工作目录');
  try {
    const info = await lstat(target);
    // lstat 能认出符号链接与 junction（Windows 的 junction 也是 reparse point），
    // 所以不必再 realpath 一次：一万文件的仓库里，那是多出来的一万次系统调用。
    if (info.isSymbolicLink()) throw new Error('非普通文件或符号链接，不记录内容');
    if (!info.isFile()) return null;
    if (info.size > HASH_BYTE_LIMIT)
      return {
        bytes: info.size,
        mode: info.mode & 0o777,
        fingerprint: `metadata:${info.size}:${info.mtimeMs}`,
        text: null,
        note: '文件超过 16 MiB，仅按大小与修改时间判断变化',
        mtime: Math.round(info.mtimeMs),
        size: info.size,
      };
    const state = stateOf(await readFile(target), budget);
    state.mode = info.mode & 0o777;
    state.mtime = Math.round(info.mtimeMs);
    state.size = info.size;
    return state;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * 每个工作目录最近一次快照。
 *
 * 每轮对话前后各做一次全目录快照，仓库大时这就是每轮几十秒的读盘与哈希。
 * 记住上一次的结果，这轮只重算真正变了的文件。
 */
const snapshotCache = new Map<string, DirectorySnapshot>();

/** 文件与上次快照相比有没有变（看修改时间与大小，不重读内容）。 */
async function unchangedSince(cwd: string, path: string, state: FileState): Promise<boolean> {
  if (state.mtime === undefined || state.size === undefined) return false;
  try {
    const info = await lstat(resolve(cwd, path));
    return info.isFile() && Math.round(info.mtimeMs) === state.mtime && info.size === state.size;
  } catch {
    return false;
  }
}

/**
 * git 仓库里有改动的文件（相对会话目录）：索引、工作区与未跟踪文件都算。
 *
 * 只列改动的，不列整个工作树 —— 大仓库上这一步是唯一还需要的全量扫描，
 * 由 git 自己 stat（有索引缓存），并且有 3 秒上限。
 */
async function dirtyPaths(cwd: string, root: string): Promise<{ paths: string[]; reason: string }> {
  const result = await git(cwd, ['status', '--porcelain=v1', '-z', '-uall', '--', '.']);
  if (!result.ok) return { paths: [], reason: result.reason };
  const prefix = slash(relative(root, cwd));
  const paths: string[] = [];
  const tokens = result.out.split('\0');
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (token.length < 4) continue;
    const code = token.slice(0, 2);
    const raw = token.slice(3);
    // 重命名与复制的旧路径在 -z 格式里是紧跟的下一个字段，跳过它。
    if (code.includes('R') || code.includes('C')) index += 1;
    const path = prefix ? (raw.startsWith(`${prefix}/`) ? raw.slice(prefix.length + 1) : '') : raw;
    if (!path || !included(path)) continue;
    paths.push(path);
  }
  return { paths, reason: '' };
}

/**
 * 轮前基线：git 仓库只记有改动的文件。
 *
 * 其余文件轮前是干净的，它们的「轮前内容」就是当时 HEAD 里的那份 —— 轮末再取，
 * 不用现在就逐个读文件算哈希。大仓库上这一下就是分钟级与秒级的差别。
 */
async function captureGitBaseline(cwd: string, root: string): Promise<DirectorySnapshot> {
  const head = await git(cwd, ['rev-parse', '--verify', 'HEAD']);
  const baseline: GitBaseline = { root, head: head.ok ? head.out.trim() || null : null };
  const dirty = await dirtyPaths(cwd, root);
  if (dirty.reason)
    return {
      files: {},
      unreadable: [],
      warnings: [`${dirty.reason}：本轮按没有变更处理`],
      git: baseline,
    };
  const files: Record<string, FileState> = Object.create(null);
  const unreadable: string[] = [];
  const warnings = new Set<string>();
  const budget = { remaining: TEXT_BUDGET };
  for (const path of dirty.paths.slice(0, FILE_LIMIT)) {
    try {
      const state = await diskState(cwd, path, budget);
      if (state) files[path] = state;
    } catch (error) {
      unreadable.push(path);
      warnings.add(`${path}: ${errorText(error)}`);
    }
  }
  if (dirty.paths.length > FILE_LIMIT) warnings.add('改动文件超过 10,000 个，本轮记录不完整');
  return { files, unreadable, warnings: [...warnings], git: baseline };
}

/**
 * 轮末的变更清单：与轮前基线比，只报真正变了的内容。
 *
 * 轮前干净的文件，轮前内容就是 HEAD 里的那份（用轮前记下的 HEAD 取，
 * 用户中途提交也不影响）；轮前就改过的文件，比的是记下来的那份内容。
 */
async function freezeGitTurn(
  baseline: GitBaseline,
  cwd: string,
  before: Record<string, FileState>,
): Promise<{ files: SavedChange[]; warnings: string[] }> {
  const dirty = await dirtyPaths(cwd, baseline.root);
  if (dirty.reason) return { files: [], warnings: [`${dirty.reason}：本轮按没有变更处理`] };
  const candidates = new Set([...Object.keys(before), ...dirty.paths]);
  const files: SavedChange[] = [];
  const warnings: string[] = [];
  const budget = { remaining: TEXT_BUDGET };
  for (const path of [...candidates].slice(0, FILE_LIMIT)) {
    try {
      const original = before[path] ?? (await trackedContent(cwd, baseline, path, budget));
      const current = await diskState(cwd, path, budget);
      if (!original && !current) continue;
      if (
        original &&
        current &&
        original.fingerprint === current.fingerprint &&
        original.mode === current.mode
      )
        continue;
      files.push({ path, before: original, after: current });
    } catch (error) {
      warnings.push(`${path}: ${errorText(error)}`);
    }
  }
  if (candidates.size > FILE_LIMIT) warnings.push('本轮改动超过 10,000 个文件，记录不完整');
  return { files, warnings };
}

/** 轮前没改过的文件：内容就是轮前 HEAD 里的那份（不在 HEAD 里就是新文件）。 */
async function trackedContent(
  cwd: string,
  baseline: GitBaseline,
  path: string,
  budget: { remaining: number },
): Promise<FileState | null> {
  if (!baseline.head) return null;
  const rootPath = slash(join(relative(baseline.root, cwd), path));
  const bytes = await gitBlob(baseline.root, `${baseline.head}:${rootPath}`);
  if (!bytes) return null;
  const state = stateOf(bytes, budget);
  state.mode = 0o644;
  return state;
}

export async function captureDirectory(
  cwd: string,
  previousPaths: string[] = [],
): Promise<DirectorySnapshot> {
  cwd = await realpath(cwd);
  const repo = await repository(cwd);
  // git 说不清（超时等）：不退回全量扫盘 —— 那正是大仓库拖垮对话的原因。
  if (repo.failed)
    return { files: {}, unreadable: [], warnings: ['git 命令超时，本轮按没有变更处理'] };
  // git 仓库：只记有改动的文件，其余按 git 的版本算没变。
  if (repo.root) return captureGitBaseline(cwd, repo.root);
  const files: Record<string, FileState> = Object.create(null);
  const unreadable: string[] = [];
  const warnings = new Set<string>();
  const budget = { remaining: TEXT_BUDGET };
  // 上一轮的快照：文件没变的直接复用，这一轮只重算变了的。
  const previous = snapshotCache.get(cwd) ?? null;
  const paths = [
    ...new Set(
      [...(await projectFilePaths(cwd)), ...previousPaths].map((path) =>
        slash(relative(cwd, resolve(cwd, path))),
      ),
    ),
  ]
    .filter(included)
    .sort();
  if (paths.length > FILE_LIMIT) warnings.add('工作目录超过 10,000 个文件，本轮记录不完整');
  for (let start = 0; start < Math.min(paths.length, FILE_LIMIT); start += SNAPSHOT_BATCH) {
    const batch = paths.slice(start, start + SNAPSHOT_BATCH);
    const results = await Promise.all(
      batch.map(async (path) => {
        // 快照本身不应进入被跟踪目录，即使用户将 cwd 指向了应用数据目录。
        if (inside(changesRoot(), resolve(cwd, path))) return null;
        try {
          // 上一轮的文件没动就直接复用：不重读、不重算哈希。
          const cached = previous?.files[path];
          if (cached && (await unchangedSince(cwd, path, cached))) return { path, state: cached };
          const state = await diskState(cwd, path, budget);
          return state ? { path, state } : null;
        } catch (error) {
          return { path, error: errorText(error) };
        }
      }),
    );
    for (const result of results) {
      if (!result) continue;
      if ('error' in result) {
        unreadable.push(result.path);
        warnings.add(`${result.path}: ${result.error}`);
        continue;
      }
      files[result.path] = result.state;
      if (result.state.note) warnings.add(result.state.note);
    }
  }
  unreadable.push(...paths.slice(FILE_LIMIT));
  const snapshot: DirectorySnapshot = { files, unreadable, warnings: [...warnings] };
  snapshotCache.set(cwd, snapshot);
  return snapshot;
}

function changesBetween(before: DirectorySnapshot, after: DirectorySnapshot): SavedChange[] {
  const unreadable = new Set([...before.unreadable, ...after.unreadable]);
  return [...new Set([...Object.keys(before.files), ...Object.keys(after.files)])]
    .sort()
    .flatMap((path) => {
      if (unreadable.has(path)) return [];
      const old = before.files[path] ?? null,
        current = after.files[path] ?? null;
      return old?.fingerprint === current?.fingerprint && old?.mode === current?.mode
        ? []
        : [{ path, before: old, after: current }];
    });
}

function fileSummary(file: SavedChange): FileChangeSummary {
  return {
    path: file.path,
    status: !file.before ? 'added' : !file.after ? 'deleted' : 'modified',
    beforeBytes: file.before?.bytes ?? null,
    afterBytes: file.after?.bytes ?? null,
    textDiff:
      (!file.before || file.before.text !== null) && (!file.after || file.after.text !== null),
  };
}

/**
 * patch 缓存：同一对前后指纹的差异算一次就够。
 *
 * 用户反复点开同一个文件、或同一轮里多次查看同一改动时，不必每次重算差异。
 */
const patchCache = new Map<string, string | null>();
const PATCH_CACHE_LIMIT = 50;

function detail(file: SavedChange, gitPatch?: string): FileChangeDetail {
  const summary = fileSummary(file);
  const key = `${file.before?.fingerprint ?? ''}:${file.after?.fingerprint ?? ''}`;
  let patch = gitPatch ?? null;
  let timedOut = false;
  if (!gitPatch && summary.textDiff) {
    if (patchCache.has(key)) patch = patchCache.get(key) ?? null;
    else {
      const result = buildUnifiedPatch(file.before?.text ?? '', file.after?.text ?? '', {
        oldName: file.before ? `a/${file.path}` : '/dev/null',
        newName: file.after ? `b/${file.path}` : '/dev/null',
        context: 3,
        timeout: 100,
      });
      timedOut = result.timedOut;
      patch = result.patch;
      if (patchCache.size >= PATCH_CACHE_LIMIT) patchCache.clear();
      patchCache.set(key, patch);
    }
  }
  return {
    ...summary,
    before: file.before?.text ?? null,
    after: file.after?.text ?? null,
    patch,
    note:
      file.before?.note ??
      file.after?.note ??
      (summary.textDiff && (timedOut || patch === null) ? '差异计算超时，仍可读取前后文本' : null),
  };
}

function changesRoot() {
  return join(app.getPath('userData'), 'chat-changes');
}
function sessionDirectory(sessionId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) throw new Error('无效会话标识');
  return join(changesRoot(), sessionId);
}
function turnPath(sessionId: string, turnId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(turnId)) throw new Error('无效轮次标识');
  return join(sessionDirectory(sessionId), `${turnId}.json.gz`);
}

/** 冻结本轮变更并落盘；返回本轮变更的文件路径（相对 cwd），供资料页登记用。 */
export async function freezeTurnChanges(
  sessionId: string,
  turnId: string,
  cwd: string,
  startedAt: string,
  runStatus: TurnChanges['runStatus'],
  before: DirectorySnapshot | null,
  unavailableReason?: string,
): Promise<string[]> {
  // 轮前快照里的仓库根是 realpath 过的：这里也规范化 cwd，路径前缀才对得上。
  if (before) cwd = await realpath(cwd);
  let files: SavedChange[] = [],
    warnings = before?.warnings ?? [],
    state: TurnChanges['state'] = 'unavailable';
  if (before?.git) {
    // git 仓库：轮末按需比一次改动清单，不再全量扫工作树。
    const result = await freezeGitTurn(before.git, cwd, before.files);
    files = result.files;
    warnings = [...new Set([...warnings, ...result.warnings])];
    state = warnings.length ? 'partial' : 'complete';
  } else if (before) {
    try {
      const after = await captureDirectory(cwd, Object.keys(before.files));
      files = changesBetween(before, after);
      warnings = [...new Set([...warnings, ...after.warnings])];
      state = warnings.length ? 'partial' : 'complete';
    } catch (error) {
      warnings = [...warnings, errorText(error)];
    }
  } else warnings = [unavailableReason ?? '未能记录轮前状态'];
  const saved: SavedTurn = {
    turnId,
    cwd,
    startedAt,
    finishedAt: new Date().toISOString(),
    runStatus,
    state,
    warnings,
    files,
  };
  const path = turnPath(sessionId, turnId);
  await mkdir(sessionDirectory(sessionId), { recursive: true });
  const temporary = `${path}.tmp`;
  await writeFile(temporary, await compress(JSON.stringify(saved)));
  await rename(temporary, path);
  return files.map((file) => file.path);
}

async function loadTurn(sessionId: string, turnId: string): Promise<SavedTurn | null> {
  try {
    return JSON.parse(
      (
        await decompress(await readFile(turnPath(sessionId, turnId)), {
          maxOutputLength: 256 * 1024 * 1024,
        })
      ).toString('utf8'),
    ) as SavedTurn;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export async function readTurnChanges(
  sessionId: string,
  turnId: string,
  includeStats = false,
): Promise<TurnChanges | null> {
  const saved = await loadTurn(sessionId, turnId);
  if (!saved) return null;
  const files: FileChangeSummary[] = [];
  for (const file of saved.files) {
    files.push({
      ...fileSummary(file),
      ...(includeStats ? { stat: diffStatOf(detail(file).patch) } : {}),
    });
    // 一次解压后顺序统计，文件间让出主进程，不并发保留整轮文本副本。
    if (includeStats) await new Promise<void>((resolve) => setImmediate(resolve));
  }
  return { ...saved, files };
}

export async function listTurnChanges(sessionId: string): Promise<TurnChanges[]> {
  let names: string[];
  try {
    names = await readdir(sessionDirectory(sessionId));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const turns: TurnChanges[] = [];
  for (const name of names.filter((name) => /^[0-9a-f-]{36}\.json\.gz$/i.test(name))) {
    const turn = await readTurnChanges(sessionId, name.slice(0, 36));
    if (turn) turns.push(turn);
  }
  return turns.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export async function readTurnFileChange(
  sessionId: string,
  turnId: string,
  path: string,
): Promise<FileChangeDetail> {
  const file = (await loadTurn(sessionId, turnId))?.files.find((file) => file.path === path);
  if (!file) throw new Error('本轮没有此文件的变更记录');
  return detail(file);
}

export async function deleteTurnChanges(sessionId: string): Promise<void> {
  await rm(sessionDirectory(sessionId), { recursive: true, force: true });
}

async function uncommitted(
  cwd: string,
  requestedPath?: string,
): Promise<{ summary: UncommittedChanges; files: SavedChange[] }> {
  cwd = await realpath(cwd);
  if (requestedPath !== undefined) {
    const target = resolve(cwd, requestedPath);
    if (!inside(cwd, target) || target === cwd) throw new Error('文件路径超出工作目录或指向目录');
    requestedPath = slash(relative(cwd, target));
    if (!included(requestedPath)) throw new Error('此文件不在审阅范围内');
  }
  const pathspec = requestedPath === undefined ? '.' : `:(literal)${requestedPath}`;
  const repo = await repository(cwd);
  const summary: UncommittedChanges = {
    available: !!repo.root,
    reason: repo.root ? null : repo.missing ? 'git-unavailable' : 'not-git',
    cwd,
    repositoryRoot: repo.root,
    head: null,
    warnings: [],
    files: [],
  };
  if (!repo.root) return { summary, files: [] };
  const head = await git(cwd, ['rev-parse', '--verify', 'HEAD']);
  if (head.ok) summary.head = head.out.trim();
  else {
    // 只有尚无首个提交可用空树；损坏的 HEAD 等错误不伪装为新仓库。
    const symbolic = await git(cwd, ['symbolic-ref', 'HEAD']);
    if (symbolic.timeout) {
      summary.warnings.push(`${symbolic.reason}：本轮按没有变更处理`);
      return { summary, files: [] };
    }
    if (!symbolic.ok) throw new Error(symbolic.reason);
  }
  const paths: string[] = [];
  if (summary.head) {
    const changed = await git(cwd, [
      'diff',
      '--relative',
      '--no-ext-diff',
      '--no-textconv',
      '--no-renames',
      '--name-only',
      '-z',
      summary.head,
      '--',
      pathspec,
    ]);
    if (!changed.ok) {
      summary.warnings.push(`${changed.reason}：本轮按没有变更处理`);
      return { summary, files: [] };
    }
    paths.push(...changed.out.split('\0'));
    const untracked = await git(cwd, [
      'ls-files',
      '--others',
      '--exclude-standard',
      '-z',
      '--',
      pathspec,
    ]);
    if (untracked.ok) paths.push(...untracked.out.split('\0'));
    else summary.warnings.push(`${untracked.reason}：未跟踪文件没有列出来`);
  } else if (requestedPath === undefined) {
    paths.push(...(await projectFilePaths(cwd)));
  } else {
    const listed = await git(cwd, [
      'ls-files',
      '--cached',
      '--others',
      '--exclude-standard',
      '-z',
      '--',
      pathspec,
    ]);
    if (!listed.ok) {
      summary.warnings.push(`${listed.reason}：本轮按没有变更处理`);
      return { summary, files: [] };
    }
    paths.push(...listed.out.split('\0'));
  }
  const before: DirectorySnapshot = { files: Object.create(null), unreadable: [], warnings: [] };
  const after: DirectorySnapshot = { files: Object.create(null), unreadable: [], warnings: [] };
  const oldBudget = { remaining: TEXT_BUDGET },
    newBudget = { remaining: TEXT_BUDGET };
  const selected = [...new Set(paths.filter(Boolean).map(slash))]
    .filter((path) => included(path) && (requestedPath === undefined || path === requestedPath))
    .sort();
  if (selected.length > FILE_LIMIT) summary.warnings.push('变更超过 10,000 个文件，列表不完整');
  for (const path of selected.slice(0, FILE_LIMIT)) {
    try {
      if (!inside(cwd, resolve(cwd, path))) throw new Error('Git 路径超出工作目录');
      const current = await diskState(cwd, path, newBudget);
      if (current) current.mode = current.mode & 0o111 ? 0o755 : 0o644;
      if (current) after.files[path] = current;
      if (!summary.head) continue;
      const gitPath = slash(relative(repo.root!, resolve(cwd, path)));
      const entry = await git(repo.root!, [
        'ls-tree',
        '-z',
        summary.head,
        '--',
        `:(literal)${gitPath}`,
      ]);
      if (!entry.ok) throw new Error(entry.reason);
      if (!entry.out) continue;
      const [mode, type, objectId] = entry.out.slice(0, entry.out.indexOf('\t')).split(' ');
      if (type !== 'blob' || mode === '120000') {
        before.unreadable.push(path);
        summary.warnings.push(`${path}: 符号链接或子模块暂不提供 diff`);
        continue;
      }
      const measured = await git(cwd, ['cat-file', '-s', objectId!]);
      if (!measured.ok) throw new Error(measured.reason);
      const size = Number(measured.out.trim());
      const blob = size > HASH_BYTE_LIMIT ? null : await gitBlob(cwd, objectId!);
      const old =
        size > HASH_BYTE_LIMIT
          ? {
              bytes: size,
              mode: 0,
              fingerprint: `git:${objectId}`,
              text: null,
              note: '文件超过 16 MiB，不提供文本 diff',
            }
          : stateOf(blob ?? Buffer.alloc(0), oldBudget);
      old.mode = mode === '100755' ? 0o755 : 0o644;
      // Git 在 Windows 不追踪 POSIX 权限，避免每个文件都因 mode 显示为改动。
      if (process.platform === 'win32' && current) current.mode = old.mode;
      before.files[path] = old;
    } catch (error) {
      before.unreadable.push(path);
      summary.warnings.push(`${path}: ${errorText(error)}`);
    }
  }
  const files = changesBetween(before, after);
  summary.warnings = [
    ...new Set([
      ...summary.warnings,
      ...files.flatMap((file) =>
        [file.before?.note, file.after?.note].filter((note): note is string => !!note),
      ),
    ]),
  ];
  summary.files = files.map(fileSummary);
  return { summary, files };
}

export async function readUncommittedChanges(cwd: string): Promise<UncommittedChanges> {
  return (await uncommitted(cwd)).summary;
}
export async function readUncommittedFileChange(
  cwd: string,
  path: string,
): Promise<FileChangeDetail> {
  const { summary, files } = await uncommitted(cwd, path);
  const file = files[0];
  if (!file) throw new Error('此文件当前没有未提交改动');
  if (summary.head && file.before && fileSummary(file).textDiff) {
    // Git 对已跟踪文件按仓库属性比较，避免把工作树 CRLF 与 blob LF 当作整文件替换。
    const patch = await git(summary.cwd, [
      'diff',
      '--no-ext-diff',
      '--no-textconv',
      '--no-renames',
      '--no-color',
      '--unified=3',
      summary.head,
      '--',
      `:(literal)${file.path}`,
    ]);
    // git 超时：退回本地算差异（前后文本还在），不假装有 git 补丁。
    return detail(file, patch.ok ? patch.out : undefined);
  }
  return detail(file);
}

/** 顶层探测：只判断会话目录能否做未提交改动审阅，不做文件扫描。
 *  供打开审阅入口的可见性判定使用——全量扫描的代价不该花在「要不要显示按钮」上。 */
export async function probeUncommitted(
  cwd: string,
): Promise<{ available: boolean; reason: 'not-git' | 'git-unavailable' | null }> {
  const repo = await repository(cwd);
  return {
    available: !!repo.root,
    reason: repo.root ? null : repo.missing ? 'git-unavailable' : 'not-git',
  };
}
