// 「有没有可索引的源文件」决定挂不挂 search_code：真实仓库要有，空目录不能有。
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';

const base = mkdtempSync(join(tmpdir(), 'tiAgent-overview-'));
vi.mock('electron', () => ({ app: { getPath: () => base } }));

import { projectOverview } from '../project-overview';

afterAll(() => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

it('有源文件的 git 仓库：给出地图，源文件数大于零（search_code 照常挂上）', async () => {
  const repo = join(base, 'repo');
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'src', 'a.ts'), 'export function alpha() {}\n');
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', '-A'], { cwd: repo });
  const overview = await projectOverview(repo);
  expect(overview.sources).toBeGreaterThan(0);
  expect(overview.text).toContain('src/a.ts');
});

it('空目录：没有源文件也没有地图（search_code 不挂）', async () => {
  const empty = join(base, 'empty');
  mkdirSync(empty, { recursive: true });
  expect(await projectOverview(empty)).toEqual({ text: '', sources: 0 });
});
