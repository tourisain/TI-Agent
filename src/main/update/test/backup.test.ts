// 更新前自动备份：备份目录不能复制进自己（无限递归），失败不能阻断更新。
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ root: '', workspace: '', userData: '' }));

vi.mock('electron', () => ({
  app: {
    getPath: () => state.userData,
  },
}));
vi.mock('../../agent/skills', () => ({ builtinSkillsDirectory: () => join(state.root, 'skills') }));
vi.mock('../../cache', () => ({ cacheDirectoryNames: new Set(['Cache']) }));
vi.mock('../../database', () => ({
  getDatabase: () => ({ exec: vi.fn() }),
}));
vi.mock('../../storage', () => ({
  storageDirectory: () => state.workspace,
  availablePath: (parent: string, name: string) => join(parent, name),
}));

const { backupBeforeUpdate } = await import('../backup');

beforeEach(() => {
  state.root = mkdtempSync(join(tmpdir(), 'tiAgent-backup-'));
  state.workspace = join(state.root, 'workspace');
  state.userData = join(state.root, 'userData');
  mkdirSync(state.workspace, { recursive: true });
  mkdirSync(state.userData, { recursive: true });
  writeFileSync(join(state.workspace, '笔记.md'), '正文');
  mkdirSync(join(state.workspace, '更新备份'), { recursive: true });
  writeFileSync(join(state.workspace, '更新备份', '旧的备份.txt'), '旧内容');
});

afterEach(() => rmSync(state.root, { recursive: true, force: true }));

it('备份到工作目录下的「更新备份」文件夹，不把自己复制进自己', async () => {
  const result = await backupBeforeUpdate('2.3.0');
  expect(result.status).toBe('saved');
  expect(result.path).toContain('更新备份');
  // 备份目录在工作目录里：复制工作目录时必须跳过「更新备份」自身，
  // 否则备份里会再套一层备份，无限递归。
  const backupDir = result.path!;
  expect(existsSync(join(backupDir, '工作目录', '笔记.md'))).toBe(true);
  expect(existsSync(join(backupDir, '工作目录', '更新备份'))).toBe(false);
});

it('备份失败时如实上报，不抛错（不能因为备份失败就装不上更新）', async () => {
  // 目标路径不可写：把工作目录换成一个文件。
  const blocked = join(state.root, 'blocked');
  writeFileSync(blocked, 'x');
  state.workspace = blocked;
  const result = await backupBeforeUpdate('2.3.0');
  expect(result.status).toBe('failed');
  expect(result.reason).toBeTruthy();
});

it('备份目录只留最近三份，旧的自动清掉', async () => {
  const backups = join(state.workspace, '更新备份');
  for (let index = 1; index <= 5; index += 1) {
    const folder = join(backups, `更新前备份 2.2.0 2020-01-0${index}`);
    mkdirSync(folder, { recursive: true });
    const when = new Date(Date.UTC(2020, 0, index));
    utimesSync(folder, when, when);
  }
  const result = await backupBeforeUpdate('2.3.0');
  expect(result.status).toBe('saved');
  const left = readdirSync(backups).filter((name) => statSync(join(backups, name)).isDirectory());
  // 新的这份 + 两份较新的旧备份。
  expect(left).toHaveLength(3);
  expect(left).toContain(basename(result.path!));
});
