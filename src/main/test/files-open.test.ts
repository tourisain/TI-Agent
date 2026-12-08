// 「打开方式」的 argv 解析：只认真实存在的文件，开关与不存在的路径都要挡掉。
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));
vi.mock('../agent/media', () => ({ stagePathsAsMedia: () => [] }));

import { fileArguments } from '../files-open';

describe('fileArguments', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ti-open-'));
  const file = join(dir, '笔记.md');
  writeFileSync(file, '# hi');

  it('跳过 argv[0]（exe 自己）与各种开关', () => {
    expect(fileArguments(['TI Agent.exe', '--hidden', file])).toEqual([file]);
    expect(fileArguments(['TI Agent.exe', '--squirrel-firstrun'])).toEqual([]);
  });

  it('不存在的路径当作没有：拖动占位不该让应用去打开它', () => {
    expect(fileArguments(['TI Agent.exe', join(dir, '不存在.md')])).toEqual([]);
  });

  it('目录不算文件', () => {
    expect(fileArguments(['TI Agent.exe', dir])).toEqual([]);
  });

  it('没有参数时返回空数组', () => {
    expect(fileArguments([])).toEqual([]);
  });
});
