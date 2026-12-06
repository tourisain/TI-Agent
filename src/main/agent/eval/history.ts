/**
 * 从自己的提交历史生成评测任务：在 base 提交上开工作树，让 Agent 在真仓库上做，
 * 用这次提交自带的测试当判据（self-bench 的做法）。
 *
 * 有效任务的判据是「base 上跑不过、这次提交后跑得过」—— 只加测试没改行为的不算，
 * 判据本身跑不过的也不算（那种任务只会制造噪声）。
 * shortcut: 任务描述只有提交信息（这个仓库是直接提交、没有 PR 描述），偏短。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, rmdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface HistoryTask {
  /** 短 sha，报告里用。 */
  id: string;
  commit: string;
  /** 这次提交的父提交：Agent 从这里开始。 */
  base: string;
  /** 给模型的任务原话：提交标题 + 正文。 */
  task: string;
  /** 这次提交碰过的测试文件。 */
  tests: string[];
  /** 判据命令（在工作树里跑）；command 写成 node 时用当前 node。 */
  verify: { command: string; args: string[] };
}

export interface CommitEntry {
  commit: string;
  subject: string;
  body: string;
  files: string[];
}

export interface VerifyResult {
  valid: boolean;
  /** base 上的退出码（0 = 判据本来就过）。 */
  before: number;
  /** 这次提交上的退出码。 */
  after: number;
  reason?: string;
}

const TEST_FILE = /\.test\.(ts|tsx|js|mjs)$/;

function git(repoRoot: string, args: string[]): string {
  const result = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0)
    throw new Error(`git ${args.join(' ')} 失败：${(result.stderr ?? '').trim()}`);
  return result.stdout;
}

/** 最近 limit 个提交里碰过测试文件的那些（合并提交不要：base 不唯一）。 */
export function candidateCommits(repoRoot: string, limit: number): CommitEntry[] {
  const log = git(repoRoot, [
    'log',
    '--no-merges',
    '-n',
    String(limit),
    '--name-only',
    '--pretty=format:%x1e%H%x1f%s%x1f%b%x1f',
  ]);
  const entries: CommitEntry[] = [];
  for (const record of log.split('\x1e')) {
    if (!record.trim()) continue;
    const [commit = '', subject = '', body = '', tail = ''] = record.split('\x1f');
    const files = tail
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (!files.some((file) => TEST_FILE.test(file))) continue;
    entries.push({ commit, subject, body: body.trim(), files });
  }
  return entries;
}

/** 一个提交能不能变成任务：没碰测试文件就返回 null。 */
export function taskOf(
  repoRoot: string,
  entry: CommitEntry,
  verifyFor: (tests: string[]) => { command: string; args: string[] },
): HistoryTask | null {
  const tests = entry.files.filter((file) => TEST_FILE.test(file));
  if (tests.length === 0) return null;
  return {
    id: entry.commit.slice(0, 7),
    commit: entry.commit,
    base: git(repoRoot, ['rev-parse', `${entry.commit}^`]).trim(),
    task: [entry.subject, entry.body].filter(Boolean).join('\n\n'),
    tests,
    verify: verifyFor(tests),
  };
}

/**
 * 在 commit 上开一个临时工作树跑一段代码，跑完就删。
 * node_modules 用 junction 指回主仓：省掉每个任务装一遍依赖（几分钟一次）。
 */
export function withWorktree<T>(repoRoot: string, commit: string, run: (dir: string) => T): T {
  const dir = join(mkdtempSync(join(tmpdir(), 'ti-eval-')), 'wt');
  git(repoRoot, ['worktree', 'add', '--detach', dir, commit]);
  const modules = join(repoRoot, 'node_modules');
  const link = join(dir, 'node_modules');
  if (existsSync(modules)) symlinkSync(modules, link, 'junction');
  try {
    return run(dir);
  } finally {
    // junction 用 rmdir 只删链接本身（不递归），不会碰到主仓的 node_modules。
    try {
      rmdirSync(link);
    } catch {
      // 没建链接或已被删掉。
    }
    try {
      git(repoRoot, ['worktree', 'remove', '--force', dir]);
    } catch {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

/** 在工作树里跑判据，返回退出码；超时或被杀都算没过。 */
export function runVerify(
  dir: string,
  verify: { command: string; args: string[] },
  timeoutMs = 180_000,
): number {
  const command = verify.command === 'node' ? process.execPath : verify.command;
  const result = spawnSync(command, verify.args, {
    cwd: dir,
    encoding: 'utf8',
    timeout: timeoutMs,
    windowsHide: true,
  });
  return result.status ?? 1;
}

/**
 * 在工作树里判一次：判据里的测试文件缺一个就按跑不过算 —— 不能交给 vitest 判，
 * 它按子串过滤，缺的文件会被静默跳过，只剩那些 base 上本来就过的旧测试。
 */
export function judge(dir: string, task: HistoryTask): number {
  if (task.tests.some((file) => !existsSync(join(dir, file)))) return 1;
  return runVerify(dir, task.verify);
}

/** 判据有效性：base 上必须跑不过，这次提交上必须跑得过。 */
export function verifyTask(repoRoot: string, task: HistoryTask): VerifyResult {
  const before = withWorktree(repoRoot, task.base, (dir) => judge(dir, task));
  if (before === 0)
    return {
      valid: false,
      before,
      after: -1,
      reason: 'base 上判据就通过了：这次提交没有可验证的行为变化',
    };
  const after = withWorktree(repoRoot, task.commit, (dir) => judge(dir, task));
  return after === 0
    ? { valid: true, before, after }
    : { valid: false, before, after, reason: '这次提交上判据仍然没过：判据本身不可靠' };
}
