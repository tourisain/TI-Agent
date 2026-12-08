/**
 * 自动 git 检查点（试验功能）：每轮结束留一份代码快照，出错能回到某一轮。
 *
 * 三条底线：
 * 1. **不进用户的分支历史**：检查点挂在独立 ref（refs/ti-agent/checkpoints/<会话 id>）上，
 *    `git log` 里看不到，用户不会误提交或误推送。
 * 2. **不动用户的工作区与暂存区**：快照用临时索引（临时 GIT_INDEX_FILE）造，
 *    用户的 `git status` 与暂存区原样不动。
 * 3. **不动用户的 HEAD**：检查点是独立提交链，只跟自己的上一份检查点相连。
 */
import { execFile } from 'node:child_process';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CheckpointRestoreView, CheckpointView } from '../../shared/session';
import { GIT_TIMEOUT_MS } from './changes';

export type Checkpoint = CheckpointView;
export type RestorePreview = CheckpointRestoreView;

/** 检查点 ref 的前缀：一眼能认出是 TI Agent 留下的，不跟用户的分支混。 */
const REF_PREFIX = 'refs/ti-agent/checkpoints/';

/** 未跟踪文件超过这个数就不打检查点：把 node_modules 之类整体打包会把主进程拖死。 */
const MAX_UNTRACKED = 3000;

/** 检查点身份：没有用户信息时 git 不肯提交，这里给一个明确的本地身份。 */
const IDENTITY = {
  GIT_AUTHOR_NAME: 'TI Agent',
  GIT_AUTHOR_EMAIL: 'ti-agent@local',
  GIT_COMMITTER_NAME: 'TI Agent',
  GIT_COMMITTER_EMAIL: 'ti-agent@local',
};

function refOf(sessionId: string): string {
  return `${REF_PREFIX}${sessionId}`;
}

function git(
  cwd: string,
  args: string[],
  env: NodeJS.ProcessEnv = {},
  // 单条 git 命令 3 秒：大仓库上 add -A 要扫整棵树，超时就放弃这一轮打点，
  // 也不能让它占着主进程（打点本身是异步的，但子进程会一直跑）。
  timeout = GIT_TIMEOUT_MS,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      { cwd, env: { ...process.env, ...env }, timeout, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) reject(new Error(String(stderr).trim() || error.message));
        else resolve(String(stdout));
      },
    );
  });
}

/** 目录是不是 git 仓库（不递归往上找：只认会话自己的目录）。 */
export async function isGitRepo(cwd: string): Promise<boolean> {
  const inside = await git(cwd, ['rev-parse', '--is-inside-work-tree']).catch(() => '');
  return inside.trim() === 'true';
}

/**
 * 用临时索引把当前工作区写成一个 tree。
 *
 * 临时索引从空开始，所以这份 tree 就是「工作区此刻的样子」：改过的、删掉的、新建的都在，
 * 被 .gitignore 忽略的不在（构建产物不该进快照）。
 */
async function worktreeTree(cwd: string): Promise<string> {
  const index = join(tmpdir(), `ti-agent-checkpoint-${process.pid}-${Date.now()}.index`);
  try {
    await git(cwd, ['add', '-A'], { GIT_INDEX_FILE: index });
    return (await git(cwd, ['write-tree'], { GIT_INDEX_FILE: index })).trim();
  } finally {
    rmSync(index, { force: true });
  }
}

/** 未跟踪文件太多就放弃打检查点：这种仓库多半没忽略 node_modules，打包会拖死主进程。 */
async function tooManyUntracked(cwd: string): Promise<boolean> {
  const listed = await git(cwd, ['ls-files', '--others', '--exclude-standard']).catch(() => '');
  const count = listed.split('\n').filter(Boolean).length;
  return count > MAX_UNTRACKED;
}

/**
 * 打一个检查点。
 *
 * @returns 新检查点；没有改动或环境不满足时返回 null（不是错误）。
 */
export async function createCheckpoint(
  cwd: string,
  sessionId: string,
  message: string,
): Promise<Checkpoint | null> {
  if (!(await isGitRepo(cwd))) return null;
  if (await tooManyUntracked(cwd)) return null;
  const tree = await worktreeTree(cwd).catch(() => '');
  if (!tree) return null;
  const ref = refOf(sessionId);
  const previous = (
    await git(cwd, ['rev-parse', '--verify', '--quiet', ref]).catch(() => '')
  ).trim();
  if (previous) {
    const previousTree = (
      await git(cwd, ['rev-parse', `${previous}^{tree}`]).catch(() => '')
    ).trim();
    // 与上一份一模一样就不重复打点。
    if (previousTree === tree) return null;
  }
  const parents = previous ? ['-p', previous] : [];
  const commit = (
    await git(cwd, ['commit-tree', tree, ...parents, '-m', message], IDENTITY)
  ).trim();
  await git(cwd, ['update-ref', ref, commit]);
  return { id: commit, message, at: new Date().toISOString() };
}

/** 列出会话留下的检查点：新的在前。 */
export async function listCheckpoints(cwd: string, sessionId: string): Promise<Checkpoint[]> {
  const out = await git(cwd, ['log', '--format=%H%x1f%aI%x1f%s', refOf(sessionId)]).catch(() => '');
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [id = '', at = '', message = ''] = line.split('\x1f');
      return { id, at, message };
    });
}

/** 检查点对应的那棵 tree。 */
async function treeOf(cwd: string, commit: string): Promise<string> {
  return (await git(cwd, ['rev-parse', `${commit}^{tree}`])).trim();
}

/**
 * 恢复会动到哪些文件：先算出来给用户看，确认后才真写。
 *
 * 检查点之后新建的文件不会被删 —— 删用户文件的风险高于留着它们。
 */
export async function previewRestore(cwd: string, commit: string): Promise<RestorePreview> {
  const tree = await treeOf(cwd, commit);
  const current = await worktreeTree(cwd);
  const out = await git(cwd, ['diff', '--name-status', tree, current]).catch(() => '');
  const files: string[] = [];
  const kept: string[] = [];
  for (const line of out.split('\n').filter(Boolean)) {
    const [status = '', ...rest] = line.split('\t');
    const path = rest.join('\t');
    if (!path) continue;
    if (status === 'A') kept.push(path);
    else files.push(path);
  }
  return { files, kept };
}

/**
 * 恢复到工作区：只改工作区文件，不动分支、暂存区与提交历史。
 *
 * 用 `git restore --worktree`（不带 --staged）写回文件，模式与二进制都按检查点里的来。
 *
 * 逐个文件写回，中途失败会留下半恢复状态（前面几个文件已是旧版、后面还是新版）。
 * 所以恢复前先记住当前工作区，出错就把已写回的文件整体退回去。
 */
export async function restoreCheckpoint(
  cwd: string,
  commit: string,
): Promise<{ restored: string[] }> {
  const tree = await treeOf(cwd, commit);
  const preview = await previewRestore(cwd, commit);
  const before = await worktreeTree(cwd);
  const restored: string[] = [];
  try {
    for (const path of preview.files) {
      await git(cwd, ['restore', '--source', tree, '--worktree', '--', path]);
      restored.push(path);
    }
  } catch (error) {
    for (const path of restored)
      await git(cwd, ['restore', '--source', before, '--worktree', '--', path]).catch(() => {});
    throw new Error(
      `恢复失败，已退回到恢复前的状态：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return { restored: preview.files };
}
