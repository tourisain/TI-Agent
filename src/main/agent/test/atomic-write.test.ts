// 原子写：内容一次到位，目录里不留临时文件，权限与符号链接都保住。
import {
  chmodSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { writeFileAtomic } from '../atomic-write';

const dir = () => mkdtempSync(join(tmpdir(), 'tiAgent-atomic-'));

describe('原子写', () => {
  it('内容写进去了，目录里不留临时文件', async () => {
    const root = dir();
    const path = join(root, 'a.txt');
    await writeFileAtomic(path, 'hello');
    expect(readFileSync(path, 'utf8')).toBe('hello');
    expect(readdirSync(root)).toEqual(['a.txt']);
  });

  // Windows 的 NTFS 没有可执行位（权限位只分只读/可写），这条只在 POSIX 上有意义。
  it.skipIf(process.platform === 'win32')('可执行位跟着原文件走', async () => {
    const root = dir();
    const path = join(root, 'run.sh');
    writeFileSync(path, '#!/bin/sh\n');
    chmodSync(path, 0o755);
    await writeFileAtomic(path, '#!/bin/sh\necho hi\n');
    expect(lstatSync(path).mode & 0o777).toBe(0o755);
  });

  // Windows 上建符号链接要管理员权限或开发者模式，这里跳过而不是假装通过。
  it.skipIf(process.platform === 'win32')('符号链接写穿，链接本身还在', async () => {
    const root = dir();
    const real = join(root, 'real.txt');
    const link = join(root, 'link.txt');
    writeFileSync(real, 'old');
    symlinkSync(real, link);
    await writeFileAtomic(link, 'new');
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, 'utf8')).toBe('new');
  });
});
