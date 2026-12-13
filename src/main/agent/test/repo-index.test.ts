// 仓库索引与检索：跨文件关联、增量更新、检索不到时的近似候选。
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const root = mkdtempSync(join(tmpdir(), 'tiAgent-index-'));
vi.mock('electron', () => ({
  app: { getPath: () => root, getVersion: () => '0.0.0' },
}));

import { cacheFilesToRemove, repoIndex, searchIndex } from '../repo-index';
import { repoIndexCacheDirectory } from '../../cache-dir';
import { renderOverview } from '../project-overview';

let cwd: string;

beforeEach(() => {
  cwd = mkdtempSync(join(root, 'repo-'));
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function write(relative: string, content: string): void {
  const file = join(cwd, relative);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, content);
}

describe('仓库索引', () => {
  it('抽出文件里的符号', async () => {
    write('src/a.ts', 'export class Widget {}\nexport function build() {}\n');
    const index = await repoIndex(cwd, ['src/a.ts']);
    expect(index.files['src/a.ts']?.symbols).toContain('Widget');
    expect(index.files['src/a.ts']?.symbols).toContain('build');
  });

  it('非源码文件不进索引', async () => {
    write('README.md', '# hi\n');
    const index = await repoIndex(cwd, ['README.md']);
    expect(Object.keys(index.files)).toHaveLength(0);
  });

  it('文件改动后索引跟着更新', async () => {
    write('src/a.ts', 'export class Widget {}\n');
    await repoIndex(cwd, ['src/a.ts']);
    write('src/a.ts', 'export class Gadget {}\nexport class Other {}\n');
    const index = await repoIndex(cwd, ['src/a.ts']);
    expect(index.files['src/a.ts']?.symbols).toContain('Gadget');
    expect(index.files['src/a.ts']?.symbols).not.toContain('Widget');
  });

  it('刚写过的缓存直接复用，不再逐文件核对', async () => {
    write('src/a.ts', 'export class Widget {}\n');
    await repoIndex(cwd, ['src/a.ts']);
    // 不带清单 = 生产路径：缓存刚写过就用，30 秒内的改动当次看不到（已记在 INDEX_FRESH_MS）。
    write('src/a.ts', 'export class Gadget {}\n');
    const again = await repoIndex(cwd);
    expect(again.files['src/a.ts']?.symbols).toContain('Widget');
  });

  it('删掉的文件从索引里移除，不再查得到', async () => {
    write('src/a.ts', 'export class Widget {}\n');
    write('src/b.ts', 'export class Gadget {}\n');
    await repoIndex(cwd, ['src/a.ts', 'src/b.ts']);
    // 删掉 b.ts，再按剩下的清单走一遍：索引里不该再留它。
    rmSync(join(cwd, 'src/b.ts'), { force: true });
    await repoIndex(cwd, ['src/a.ts']);
    // 不带清单的调用会直接命中刚写过的缓存 —— 拿到的就是落盘的那份索引。
    const cached = await repoIndex(cwd);
    expect(cached.files['src/a.ts']?.symbols).toContain('Widget');
    expect(cached.files['src/b.ts']).toBeUndefined();
  });

  it('渲染出仓库地图', async () => {
    write('src/a.ts', 'export class Widget {}\n');
    const index = await repoIndex(cwd, ['src/a.ts']);
    const overview = renderOverview(index);
    expect(overview).toContain('src/a.ts');
    expect(overview).toContain('Widget');
  });

  it('构建产物与依赖不进索引', async () => {
    write('dist/bundle.ts', 'export function bundled() {}\n');
    write('node_modules/pkg/index.ts', 'export function fromDependency() {}\n');
    write('src/a.ts', 'export class Widget {}\n');
    const index = await repoIndex(cwd, ['dist/bundle.ts', 'node_modules/pkg/index.ts', 'src/a.ts']);
    expect(Object.keys(index.files)).toEqual(['src/a.ts']);
  });

  it('时间预算用尽时给出已索引的部分并说明不完整', async () => {
    write('src/a.ts', 'export class Widget {}\n');
    // 截止时间给到过去：这一轮不扫任何文件。
    const index = await repoIndex(cwd, ['src/a.ts'], { deadline: Date.now() - 1 });
    expect(Object.keys(index.files)).toHaveLength(0);
    expect(index.warning).toContain('后台补全');
    // 仓库地图要如实说明只覆盖了一部分。
    const partial = await repoIndex(cwd, ['src/a.ts']);
    expect(renderOverview(partial, [], '仓库较大')).toContain('只是部分内容');
  });

  it('预算用尽后后台把剩下的文件补进缓存', async () => {
    write('src/a.ts', 'export class Widget {}\n');
    write('src/b.ts', 'export class Gadget {}\n');
    const index = await repoIndex(cwd, ['src/a.ts', 'src/b.ts'], { deadline: Date.now() - 1 });
    expect(Object.keys(index.files)).toHaveLength(0);
    // 等后台补全：缓存里最终要有这两个文件。
    for (let attempt = 0; attempt < 50; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      const cached = JSON.parse(
        readFileSync(
          join(
            repoIndexCacheDirectory(),
            `${createHash('sha256').update(cwd).digest('hex').slice(0, 16)}.json`,
          ),
          'utf8',
        ),
      ) as { files: Record<string, unknown> };
      if (Object.keys(cached.files).length === 2) {
        expect(Object.keys(cached.files).sort()).toEqual(['src/a.ts', 'src/b.ts']);
        return;
      }
    }
    throw new Error('后台补全没有在预期时间内完成');
  });

  it('没有文件变过时不再重写缓存', async () => {
    write('src/a.ts', 'export class Widget {}\n');
    await repoIndex(cwd, ['src/a.ts']);
    const cacheFile = join(
      repoIndexCacheDirectory(),
      `${createHash('sha256').update(cwd).digest('hex').slice(0, 16)}.json`,
    );
    expect(existsSync(cacheFile)).toBe(true);
    // 在缓存里留个记号：文件没变过就不该重写，记号得还在。
    const cached = JSON.parse(readFileSync(cacheFile, 'utf8')) as Record<string, unknown>;
    writeFileSync(cacheFile, JSON.stringify({ ...cached, __marker: 'keep' }), 'utf8');
    await repoIndex(cwd, ['src/a.ts']);
    expect((JSON.parse(readFileSync(cacheFile, 'utf8')) as Record<string, unknown>).__marker).toBe(
      'keep',
    );
  });

  it('文件变过之后缓存照常更新', async () => {
    write('src/a.ts', 'export class Widget {}\n');
    await repoIndex(cwd, ['src/a.ts']);
    const cacheFile = join(
      repoIndexCacheDirectory(),
      `${createHash('sha256').update(cwd).digest('hex').slice(0, 16)}.json`,
    );
    write('src/a.ts', 'export class Gadget {}\n');
    await repoIndex(cwd, ['src/a.ts']);
    const cached = JSON.parse(readFileSync(cacheFile, 'utf8')) as {
      files: Record<string, { symbols: string[] }>;
    };
    expect(cached.files['src/a.ts']?.symbols).toContain('Gadget');
  });
});

describe('跨文件检索', () => {
  it('找到定义处与引用处', async () => {
    write('src/a.ts', 'export class Widget {}\n');
    write('src/b.ts', 'import { Widget } from "./a";\nconst w = new Widget();\n');
    const index = await repoIndex(cwd, ['src/a.ts', 'src/b.ts']);
    const hits = searchIndex(index, 'Widget');
    expect(hits.some((hit) => hit.kind === '定义' && hit.file === 'src/a.ts')).toBe(true);
    expect(hits.some((hit) => hit.kind === '引用' && hit.file === 'src/b.ts')).toBe(true);
  });

  it('搜不到时给出最接近的候选（缺页纠错）', async () => {
    write('src/a.ts', 'export class WidgetRenderer {}\n');
    const index = await repoIndex(cwd, ['src/a.ts']);
    const hits = searchIndex(index, 'Widget');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]?.symbol).toBe('WidgetRenderer');
  });

  it('空查询不返回任何东西', async () => {
    const index = await repoIndex(cwd, []);
    expect(searchIndex(index, '   ')).toHaveLength(0);
  });
});

describe('缓存裁剪', () => {
  const file = (name: string, size: number, mtime: number) => ({ path: name, size, mtime });

  it('份数超了删最旧的，最新的那份留着', () => {
    const files = [file('a', 10, 1), file('b', 10, 2), file('c', 10, 3)];
    expect(cacheFilesToRemove(files, 2, 10_000)).toEqual(new Set(['a']));
  });

  it('字节超了先删最旧的，最新的那份永远留着', () => {
    const files = [file('a', 100, 1), file('b', 100, 2), file('c', 100, 3)];
    // 三份共 300 字节，上限 250：砍掉最旧的 a 就够了。
    expect(cacheFilesToRemove(files, 50, 250)).toEqual(new Set(['a']));
    // 上限 100：b 也得砍，最新的 c 单独留着（它可能是刚写的）。
    expect(cacheFilesToRemove(files, 50, 100)).toEqual(new Set(['a', 'b']));
  });

  it('没超上限就一个都不删', () => {
    const files = [file('a', 10, 1), file('b', 10, 2)];
    expect(cacheFilesToRemove(files, 50, 10_000)).toEqual(new Set());
  });
});
