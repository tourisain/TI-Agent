// 变更快照的边界：git 命令最多等 3 秒，超时按「没有变更」处理；
// git 仓库只按需记有改动的文件，不再每轮全量扫工作树。
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fsPromises from 'node:fs/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 30_000 });

const profile = vi.hoisted(() => ({ path: '' }));
/** 假 git：按命令给出可编排的回答，失败时模拟「超时」。 */
const git = vi.hoisted(() => ({
  root: '',
  head: '',
  status: '',
  blobs: {} as Record<string, string>,
  fail: null as null | { killed?: boolean; stderr?: string },
  calls: [] as string[][],
}));

vi.mock('electron', () => ({ app: { getPath: () => profile.path } }));
vi.mock('node:fs/promises', { spy: true });
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFile: (
      file: string,
      args: string[],
      options: unknown,
      callback: (error: unknown, stdout: unknown, stderr: unknown) => void,
    ) => {
      git.calls.push(args);
      if (git.fail) {
        const error = Object.assign(new Error('killed'), git.fail);
        callback(error, '', '');
        return;
      }
      const out = args.includes('status')
        ? git.status
        : args.includes('--show-toplevel')
          ? ((options as { cwd?: string } | undefined)?.cwd ?? git.root)
          : args.includes('--verify')
            ? git.head
            : args[0] === 'cat-file'
              ? Buffer.from(git.blobs[args[2] ?? ''] ?? '')
              : '';
      callback(null, { stdout: out, stderr: '' }, undefined);
    },
  };
});

import {
  captureDirectory,
  freezeTurnChanges,
  GIT_TIMEOUT_MS,
  isGitTimeout,
  readTurnChanges,
  readTurnFileChange,
} from '../changes';

let root: string;
let cwd: string;
let sessionId: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tiAgent-changes-bound-'));
  cwd = join(root, 'project');
  mkdirSync(cwd);
  profile.path = join(root, 'profile');
  sessionId = randomUUID();
  git.root = cwd;
  git.head = 'HEADSHA';
  git.status = '';
  git.blobs = {};
  git.fail = null;
  git.calls = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('超时的判定与 3 秒上限', () => {
  expect(GIT_TIMEOUT_MS).toBe(3000);
  expect(isGitTimeout({ killed: true })).toBe(true);
  expect(isGitTimeout(new Error('boom'))).toBe(false);
  expect(isGitTimeout(null)).toBe(false);
});

it('git 超时：按「没有变更」处理并留一句说明', async () => {
  git.fail = { killed: true };
  const snapshot = await captureDirectory(cwd);
  expect(snapshot.files).toEqual({});
  expect(snapshot.warnings.join()).toContain('超时');
  expect(snapshot.warnings.join()).toContain('没有变更');
});

it('git 仓库：轮前只读有改动的文件，轮末只报真正变了的', async () => {
  writeFileSync(join(cwd, 'a.txt'), 'A\n');
  writeFileSync(join(cwd, 'b.txt'), 'B\n');
  writeFileSync(join(cwd, 'clean.txt'), 'C\n');
  // a.txt 已改、b.txt 未跟踪、clean.txt 干净。
  git.status = ' M a.txt\0?? b.txt\0';
  const before = await captureDirectory(cwd);
  expect(Object.keys(before.files).sort()).toEqual(['a.txt', 'b.txt']);
  // 干净的文件根本没被读过：不再逐个读工作树算哈希。
  const read = vi.mocked(fsPromises.readFile);
  const readPaths = read.mock.calls.map(([path]) => String(path));
  expect(readPaths.some((path) => path.includes('clean.txt'))).toBe(false);

  writeFileSync(join(cwd, 'a.txt'), 'A2\n');
  const turn = randomUUID();
  await freezeTurnChanges(sessionId, turn, cwd, new Date().toISOString(), 'completed', before);
  const saved = await readTurnChanges(sessionId, turn);
  expect(saved?.files.map((file) => ({ path: file.path, status: file.status }))).toEqual([
    { path: 'a.txt', status: 'modified' },
  ]);
});

it('轮末 git 超时：按「没有变更」处理并留一句说明', async () => {
  writeFileSync(join(cwd, 'a.txt'), 'A\n');
  git.status = ' M a.txt\0';
  const before = await captureDirectory(cwd);
  git.fail = { killed: true };
  const turn = randomUUID();
  await freezeTurnChanges(sessionId, turn, cwd, new Date().toISOString(), 'completed', before);
  const saved = await readTurnChanges(sessionId, turn);
  expect(saved?.files).toEqual([]);
  expect(saved?.warnings.join()).toContain('没有变更');
});

it('git 仓库里轮前干净的文件：轮前内容取自当时的 HEAD', async () => {
  writeFileSync(join(cwd, 'a.txt'), 'HEAD\n');
  git.blobs['HEADSHA:a.txt'] = 'HEAD\n';
  // 轮前文件是干净的（git status 什么都不报），轮后被改了。
  const before = await captureDirectory(cwd);
  expect(Object.keys(before.files)).toEqual([]);
  git.status = ' M a.txt\0';
  writeFileSync(join(cwd, 'a.txt'), 'WORK\n');
  const turn = randomUUID();
  await freezeTurnChanges(sessionId, turn, cwd, new Date().toISOString(), 'completed', before);
  const saved = await readTurnChanges(sessionId, turn);
  expect(saved?.files.map((file) => file.path)).toEqual(['a.txt']);
  const detail = await readTurnFileChange(sessionId, turn, 'a.txt');
  expect(detail.before).toBe('HEAD\n');
  expect(detail.after).toBe('WORK\n');
});
