// dist 清理脚本：保留最近三个版本的安装包与 blockmap，删掉更老的。
// 差分更新要拿上一版的 blockmap，更新失败要能回退重装 —— 所以历史版本不能随手删。
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { pruneDist } from '../prune-dist.ts';

let dist: string;

beforeEach(() => {
  dist = mkdtempSync(join(tmpdir(), 'tiAgent-prune-'));
});
afterEach(() => rmSync(dist, { recursive: true, force: true }));

/** 造一个版本的安装包与 blockmap。 */
function addVersion(version: string) {
  writeFileSync(join(dist, `TI-Agent-${version}-win-x64.exe`), 'x');
  writeFileSync(join(dist, `TI-Agent-${version}-win-x64.exe.blockmap`), 'x');
}

const left = () => readdirSync(dist).sort();

beforeEach(() => {
  writeFileSync(join(dist, 'latest.yml'), 'version: 2.4.0\n');
  writeFileSync(join(dist, 'builder-debug.yml'), 'x');
});

it('版本超过三个时只删最老的，保留最近三个', () => {
  for (const version of ['2.1.0', '2.2.1', '2.2.2', '2.3.0', '2.4.0']) addVersion(version);
  // 删掉两个版本，每个版本两个文件（.exe 与 .blockmap）。
  expect(pruneDist(dist, 3)).toBe(4);
  expect(left()).toEqual([
    'TI-Agent-2.2.2-win-x64.exe',
    'TI-Agent-2.2.2-win-x64.exe.blockmap',
    'TI-Agent-2.3.0-win-x64.exe',
    'TI-Agent-2.3.0-win-x64.exe.blockmap',
    'TI-Agent-2.4.0-win-x64.exe',
    'TI-Agent-2.4.0-win-x64.exe.blockmap',
    'builder-debug.yml',
    'latest.yml',
  ]);
});

it('版本不超过三个时什么都不删', () => {
  for (const version of ['2.2.2', '2.3.0', '2.4.0']) addVersion(version);
  expect(pruneDist(dist, 3)).toBe(0);
  expect(left().filter((name) => name.startsWith('TI-Agent-'))).toHaveLength(6);
});

it('latest.yml 与 builder-debug.yml 不受影响', () => {
  addVersion('2.4.0');
  pruneDist(dist, 3);
  expect(left()).toContain('latest.yml');
  expect(left()).toContain('builder-debug.yml');
});

it('版本号按数值排序：2.10.0 比 2.9.0 新', () => {
  for (const version of ['2.9.0', '2.10.0', '2.11.0', '2.12.0']) addVersion(version);
  pruneDist(dist, 3);
  const versions = left()
    .filter((name) => name.endsWith('.exe'))
    .map((name) => /^TI-Agent-(\d+\.\d+\.\d+)-/.exec(name)![1]);
  expect(versions.sort()).toEqual(['2.10.0', '2.11.0', '2.12.0']);
});
