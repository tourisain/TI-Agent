// 出包入口：把 electron-builder 的下载镜像固化在这里，不靠 shell 里手动设环境变量。
// 理由与镜像常量见 builder-env.ts。
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyBuilderMirrors } from './builder-env.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
applyBuilderMirrors();

const builder = join(root, 'node_modules', 'electron-builder', 'out', 'cli', 'cli.js');
// 额外参数原样透传（package:dir 用 --dir 只出解包目录，不做安装包）。
const result = spawnSync(
  process.execPath,
  [builder, '--publish', 'never', ...process.argv.slice(2)],
  { cwd: root, stdio: 'inherit' },
);
process.exit(result.status ?? 1);
