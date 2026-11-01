// 侧边栏的 Git 状态：分支名 + 工作区改动数（试验功能「侧边栏 Git」，默认关闭）。
//
// 每次都跑 git 太贵（侧边栏一次渲染就是 N 个项目），所以按项目缓存 10 秒。
import { execFile } from 'node:child_process';
import { projectLocation } from './api';
import { experimentEnabled } from '../settings/prefs';

/** Git 状态：不在仓库里时两个字段都是 null。 */
export interface ProjectGitStatus {
  /** 当前分支；分离 HEAD、非仓库、远端项目都是 null。 */
  branch: string | null;
  /** 工作区里改动的条目数（已改 + 未跟踪）；读不出来时为 null（不是 0）。 */
  changed: number | null;
  /** 比远端跟踪分支领先的提交数；没有上游或读不出来时是 null。 */
  ahead: number | null;
  /** 比远端跟踪分支落后的提交数；没有上游或读不出来时是 null。 */
  behind: number | null;
}

const CACHE_TTL_MS = 10_000;
const cache = new Map<string, { at: number; status: ProjectGitStatus }>();

/** 跑一条 git 命令：失败或超时都返回 null，不把错误抛给界面。 */
function gitLine(directory: string, args: string[], timeout = 3000): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      'git',
      args,
      {
        cwd: directory,
        timeout,
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024,
      },
      (error, stdout) => resolve(error ? null : stdout),
    );
  });
}

/** 工作区里改动的条目数：`git status --porcelain` 每行一条（未跟踪目录算一条）。 */
export async function gitChangedCount(directory: string): Promise<number | null> {
  const out = await gitLine(directory, ['status', '--porcelain']);
  if (out === null) return null;
  return out.split('\n').filter(Boolean).length;
}

/**
 * 与远端跟踪分支的领先/落后提交数。
 *
 * 只读本地记录的上游位置（不联网 fetch）：`rev-list --left-right --count` 输出「ahead behind」。
 * 没有上游（新建分支没推过）时读不出来，两个都是 null。
 */
export async function gitAheadBehind(
  directory: string,
): Promise<{ ahead: number; behind: number } | null> {
  const out = await gitLine(directory, [
    'rev-list',
    '--left-right',
    '--count',
    'HEAD...@{upstream}',
  ]);
  if (out === null) return null;
  const [ahead = '', behind = ''] = out.trim().split(/\s+/);
  const values = [Number(ahead), Number(behind)];
  if (values.some((value) => !Number.isFinite(value))) return null;
  return { ahead: values[0]!, behind: values[1]! };
}

/** 本地项目的 Git 状态；远端项目的仓库在另一台机器上，不去连它。 */
export async function projectGitStatus(id: unknown): Promise<ProjectGitStatus> {
  // 试验功能「侧边栏 Git」没开就不给状态：界面层也拦一道，这里是主进程的兜底。
  if (!experimentEnabled('git-sidebar'))
    return { branch: null, changed: null, ahead: null, behind: null };
  const location = projectLocation(id);
  if (location.kind !== 'local') return { branch: null, changed: null, ahead: null, behind: null };
  const key = location.path;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.status;
  const [branch, changed, tracking] = await Promise.all([
    gitLine(location.path, ['symbolic-ref', '--short', 'HEAD']),
    gitChangedCount(location.path),
    gitAheadBehind(location.path),
  ]);
  const status: ProjectGitStatus = {
    branch: branch?.trim() || null,
    changed,
    ahead: tracking?.ahead ?? null,
    behind: tracking?.behind ?? null,
  };
  // 分支与改动数都读不到：不是 git 目录（或 git 缺失），侧边栏就不显示这一行。
  if (status.branch === null && status.changed === null)
    return { branch: null, changed: null, ahead: null, behind: null };
  cache.set(key, { at: Date.now(), status });
  return status;
}
