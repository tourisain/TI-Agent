// 自动 git 检查点：快照不进用户分支历史，恢复只改工作区。
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createCheckpoint,
  isGitRepo,
  listCheckpoints,
  previewRestore,
  restoreCheckpoint,
} from '../checkpoint';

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
  cwd = mkdtempSync(join(tmpdir(), 'ti-checkpoint-'));
  git(['init', '-q']);
  // 关掉自动换行转换：这样快照与恢复是逐字节的，测试不被 git 的行尾归一化搅乱。
  git(['config', 'core.autocrlf', 'false']);
  writeFileSync(join(cwd, 'a.txt'), '一\n');
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'init']);
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('自动检查点', () => {
  it('不是 git 目录就当没有', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'ti-plain-'));
    try {
      expect(await isGitRepo(plain)).toBe(false);
      expect(await createCheckpoint(plain, 's1', 'x')).toBeNull();
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it('打点后工作区与暂存区原样不动，用户分支历史也不多提交', async () => {
    writeFileSync(join(cwd, 'a.txt'), '二\n');
    git(['add', 'a.txt']);
    const before = git(['status', '--porcelain']);
    const head = git(['rev-parse', 'HEAD']).trim();

    const point = await createCheckpoint(cwd, 's1', '第一轮');
    expect(point).not.toBeNull();

    // 用户的暂存区与 HEAD 都没被我们动过。
    expect(git(['status', '--porcelain'])).toBe(before);
    expect(git(['rev-parse', 'HEAD']).trim()).toBe(head);
    expect(git(['log', '--oneline']).split('\n').filter(Boolean)).toHaveLength(1);
  });

  it('内容没变就不重复打点', async () => {
    expect(await createCheckpoint(cwd, 's1', '第一轮')).not.toBeNull();
    expect(await createCheckpoint(cwd, 's1', '第二轮')).toBeNull();
    writeFileSync(join(cwd, 'a.txt'), '改了\n');
    expect(await createCheckpoint(cwd, 's1', '第三轮')).not.toBeNull();
    expect(await listCheckpoints(cwd, 's1')).toHaveLength(2);
  });

  it('恢复只把文件写回工作区，不动分支与暂存区', async () => {
    writeFileSync(join(cwd, 'a.txt'), '一\n');
    const point = await createCheckpoint(cwd, 's1', '第一轮');
    writeFileSync(join(cwd, 'a.txt'), '二\n');
    writeFileSync(join(cwd, 'new.txt'), '新文件\n');

    const preview = await previewRestore(cwd, point!.id);
    expect(preview.files).toContain('a.txt');
    // 检查点之后新建的文件不会被删。
    expect(preview.kept).toContain('new.txt');

    const head = git(['rev-parse', 'HEAD']).trim();
    const result = await restoreCheckpoint(cwd, point!.id);
    expect(result.restored).toContain('a.txt');
    expect(readFileSync(join(cwd, 'a.txt'), 'utf8')).toBe('一\n');
    // 新建的文件还在：恢复不删用户文件。
    expect(readFileSync(join(cwd, 'new.txt'), 'utf8')).toBe('新文件\n');
    expect(git(['rev-parse', 'HEAD']).trim()).toBe(head);
  });

  it('检查点带上新建的文件', async () => {
    writeFileSync(join(cwd, 'new.txt'), '新文件\n');
    const point = await createCheckpoint(cwd, 's1', '第一轮');
    rmSync(join(cwd, 'new.txt'));
    expect(await previewRestore(cwd, point!.id)).toMatchObject({ files: ['new.txt'] });
    await restoreCheckpoint(cwd, point!.id);
    expect(readFileSync(join(cwd, 'new.txt'), 'utf8')).toBe('新文件\n');
  });
});
