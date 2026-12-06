// 从提交历史生成评测任务：只有「base 上跑不过、提交后跑得过」的才算有效任务。
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { candidateCommits, taskOf, verifyTask, withWorktree } from '../eval/history';

const repo = mkdtempSync(join(tmpdir(), 'tiAgent-eval-history-'));
const verifyFor = () => ({ command: 'node', args: ['--test'] });

function git(args: string[]): void {
  const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
}

function commit(message: string): void {
  git(['add', '-A']);
  git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', message]);
}

const SRC_BUGGY = 'export function add(a, b) {\n  if (a < 0) return 0;\n  return a + b;\n}\n';
const SRC_FIXED = 'export function add(a, b) {\n  return a + b;\n}\n';
const TEST = `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from './src.js';\ntest('add', () => { assert.equal(add(-1, 2), 1); });\n`;

beforeAll(() => {
  git(['init', '-q']);
  writeFileSync(join(repo, 'src.js'), SRC_BUGGY);
  writeFileSync(join(repo, 'add.test.js'), TEST);
  commit('起点：add 对负数返回 0，测试已经写好（红）');
  writeFileSync(join(repo, 'src.js'), SRC_FIXED);
  writeFileSync(join(repo, 'add.test.js'), `${TEST}// 顺手补一句注释，让这次提交也碰了测试文件\n`);
  commit('修好 add：负数也相加');
  writeFileSync(join(repo, 'add.test.js'), `${TEST}// 只改注释\n`);
  commit('只改测试文件的注释，行为没变');
  writeFileSync(join(repo, 'README.md'), '# 说明\n');
  commit('docs: 补一份说明');
  // 新加一个测试文件（base 上不存在）+ 补上被测的实现：判据文件在 base 上缺失，按跑不过算。
  writeFileSync(
    join(repo, 'src.js'),
    `${SRC_FIXED}export function mul(a, b) {\n  return a * b;\n}\n`,
  );
  writeFileSync(
    join(repo, 'mul.test.js'),
    "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { mul } from './src.js';\ntest('mul', () => { assert.equal(mul(2, 3), 6); });\n",
  );
  commit('补一个 mul 函数和它的测试');
});

afterAll(() => rmSync(repo, { recursive: true, force: true, maxRetries: 5 }));

describe('从提交历史生成任务', () => {
  it('只挑碰过测试文件的提交', () => {
    const subjects = candidateCommits(repo, 10).map((entry) => entry.subject);
    expect(subjects).toContain('修好 add：负数也相加');
    expect(subjects).toContain('只改测试文件的注释，行为没变');
    expect(subjects).not.toContain('docs: 补一份说明');
  });

  it('任务带着 base、任务原话与判据', () => {
    const entry = candidateCommits(repo, 10).find((item) => item.subject.startsWith('修好 add'))!;
    const task = taskOf(repo, entry, verifyFor)!;
    expect(task.id).toHaveLength(7);
    expect(task.base).not.toBe(task.commit);
    expect(task.task).toBe('修好 add：负数也相加');
    expect(task.tests).toEqual(['add.test.js']);
  });

  it('没碰测试文件的提交变不成任务', () => {
    expect(
      taskOf(repo, { commit: 'x', subject: 's', body: '', files: ['README.md'] }, verifyFor),
    ).toBeNull();
  });
});

describe('判据有效性', () => {
  it('base 跑不过、提交后跑得过：有效任务', () => {
    const entry = candidateCommits(repo, 10).find((item) => item.subject.startsWith('修好 add'))!;
    expect(verifyTask(repo, taskOf(repo, entry, verifyFor)!)).toMatchObject({
      valid: true,
      before: 1,
      after: 0,
    });
  });

  it('新加测试文件的提交：base 上判据文件不存在，按跑不过算', () => {
    const entry = candidateCommits(repo, 10).find((item) => item.subject.startsWith('补一个 mul'))!;
    expect(verifyTask(repo, taskOf(repo, entry, verifyFor)!)).toMatchObject({
      valid: true,
      before: 1,
      after: 0,
    });
  });

  it('只改注释的提交：base 上就过，不算任务', () => {
    const entry = candidateCommits(repo, 10).find((item) =>
      item.subject.startsWith('只改测试文件'),
    )!;
    const result = verifyTask(repo, taskOf(repo, entry, verifyFor)!);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('base 上判据就通过了');
  });

  it('工作树跑完就删干净', () => {
    const before = spawnSync('git', ['worktree', 'list'], { cwd: repo, encoding: 'utf8' }).stdout;
    withWorktree(repo, 'HEAD', (dir) => expect(dir).toContain('ti-eval-'));
    const after = spawnSync('git', ['worktree', 'list'], { cwd: repo, encoding: 'utf8' }).stdout;
    expect(after).toBe(before);
    expect(
      spawnSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' }).stdout,
    ).toBe('');
  });
});
