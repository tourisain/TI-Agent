// 路径判定与仓库地图的回归。
//
// isInside 曾用 startsWith('..') 判外部，把合法子目录 `..foo` 误判成外部
// （全局 skill 与项目 skill 的归属判定都依赖它）。仓库地图是自动读仓库文件
// 给模型的那张清单，预算与空结果都要有明确行为。
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const root = mkdtempSync(join(tmpdir(), 'tiAgent-paths-'));
vi.mock('electron', () => ({ app: { getPath: () => root } }));

import { isInside } from '../pi';
import { repoIndex } from '../repo-index';
import { renderOverview } from '../project-overview';

let cwd = '';

afterEach(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('isInside', () => {
  it('子目录算在里面', () => {
    expect(isInside(join(root, 'a', 'b.ts'), root)).toBe(true);
  });

  it('以 .. 开头的合法目录名不算外部', () => {
    // `..foo` 是普通子目录名，不能因为 startsWith('..') 就被当成外部。
    expect(isInside(join(root, '..foo', 'b.ts'), root)).toBe(true);
  });

  it('真正的上级目录算外部', () => {
    expect(isInside(join(root, '..', 'other.ts'), root)).toBe(false);
  });

  it('目录自身不算在里面', () => {
    expect(isInside(root, root)).toBe(false);
  });
});

describe('仓库地图', () => {
  beforeEach(() => {
    cwd = mkdtempSync(join(root, 'repo-'));
  });
  it('列出每个文件的符号', async () => {
    mkdirSync(join(cwd, 'src'), { recursive: true });
    writeFileSync(
      join(cwd, 'src', 'a.ts'),
      'export class Widget {}\nexport function build() {}\nconst x = 1;\n',
    );
    const overview = renderOverview(await repoIndex(cwd, ['src/a.ts']));
    expect(overview).toContain('src/a.ts');
    expect(overview).toContain('Widget');
    expect(overview).toContain('build');
  });

  it('非源码文件不进地图', async () => {
    writeFileSync(join(cwd, 'README.md'), '# hi\n');
    expect(renderOverview(await repoIndex(cwd, ['README.md']))).toBe('');
  });

  it('读不到的文件不报错，只是不出现在地图里', async () => {
    const overview = renderOverview(await repoIndex(cwd, ['src/missing.ts']));
    expect(overview).toBe('');
  });
});
