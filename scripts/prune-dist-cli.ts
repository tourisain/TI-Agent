// 出包后清理 dist/：保留最近 3 个版本的安装包与 blockmap，删掉更老的。
// latest.yml 只留一份（永远指向当前版本），builder-debug.yml 每次出包都重写。
//
// 为什么保留历史版本：差分更新要拿上一版的 blockmap；更新失败要能回退重装。
// 详细约定见 docs/update-publish.md。
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
// Node 跑 TypeScript 时，import 必须带 .ts 扩展名（不带会 ERR_MODULE_NOT_FOUND）。
import { distVersions, pruneDist } from './prune-dist.ts';

const KEEP = 3;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');

const removed = pruneDist(dist, KEEP);
const versions = distVersions(dist);
console.log(
  removed > 0
    ? `清理完成，保留最近 ${KEEP} 个版本：${versions.join('、')}`
    : `无需清理（现有 ${versions.length} 个版本，不超过 ${KEEP} 个）：${versions.join('、')}`,
);
