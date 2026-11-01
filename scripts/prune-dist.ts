// dist 清理的纯逻辑：按版本号决定留哪几个版本、删哪些文件。
// CLI 入口在 prune-dist-cli.ts（这样本模块可以被单测直接 import）。
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const VERSION_PATTERN = /^TI-Agent-(\d+\.\d+\.\d+)-/;

/** 按版本号从新到旧排（分段比数字，避免 2.10.0 排在 2.9.0 前面）。 */
export function byVersionDesc(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) if (pa[i] !== pb[i]) return (pb[i] ?? 0) - (pa[i] ?? 0);
  return 0;
}

/** 清理 dist 目录：保留最近 keep 个版本的安装包与 blockmap，删掉更老的。返回删掉的文件数。 */
export function pruneDist(dist: string, keep: number): number {
  if (!existsSync(dist)) return 0;
  const versions = new Set<string>();
  for (const name of readdirSync(dist)) {
    const match = VERSION_PATTERN.exec(name);
    if (match) versions.add(match[1]!);
  }
  const kept = new Set([...versions].sort(byVersionDesc).slice(0, keep));
  let removed = 0;
  for (const name of readdirSync(dist)) {
    const match = VERSION_PATTERN.exec(name);
    if (!match || kept.has(match[1]!)) continue;
    const file = join(dist, name);
    if (!statSync(file).isFile()) continue;
    rmSync(file, { force: true });
    removed += 1;
  }
  return removed;
}

/** dist 里现存的版本号，从新到旧。 */
export function distVersions(dist: string): string[] {
  if (!existsSync(dist)) return [];
  const versions = new Set<string>();
  for (const name of readdirSync(dist)) {
    const match = VERSION_PATTERN.exec(name);
    if (match) versions.add(match[1]!);
  }
  return [...versions].sort(byVersionDesc);
}
