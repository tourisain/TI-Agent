// 侧边栏的 Git 状态：分支与工作区改动条目数。
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const experiments = vi.hoisted(() => ({ enabled: false }));

// 试验功能「侧边栏 Git」默认关闭：主进程也要守门，不能只靠界面拦。
vi.mock('../../settings/prefs', () => ({ experimentEnabled: () => experiments.enabled }));

import { gitChangedCount, projectGitStatus } from '../git-status';

let cwd = '';

function git(args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'test',
      GIT_AUTHOR_EMAIL: 'test@local',
      GIT_COMMITTER_NAME: 'test',
      GIT_COMMITTER_EMAIL: 'test@local',
    },
  });
}

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'ti-git-status-'));
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('侧边栏 Git 状态', () => {
  it('干净的工作区没有改动', async () => {
    git(['init', '-q']);
    writeFileSync(join(cwd, 'a.txt'), '一\n');
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'init']);
    expect(await gitChangedCount(cwd)).toBe(0);
  });

  it('改了文件与新增文件都算改动', async () => {
    git(['init', '-q']);
    writeFileSync(join(cwd, 'a.txt'), '一\n');
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'init']);
    writeFileSync(join(cwd, 'a.txt'), '二\n');
    writeFileSync(join(cwd, 'b.txt'), '新\n');
    expect(await gitChangedCount(cwd)).toBe(2);
  });

  it('不是 git 目录时读不出改动数（是 null，不是 0）', async () => {
    expect(await gitChangedCount(cwd)).toBeNull();
  });

  it('试验功能没开时不给 Git 状态', async () => {
    experiments.enabled = false;
    // 连项目都不用解析：守门在读盘之前。
    expect(await projectGitStatus('p1')).toEqual({
      branch: null,
      changed: null,
      ahead: null,
      behind: null,
    });
  });
});
