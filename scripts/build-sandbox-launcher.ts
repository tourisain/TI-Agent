// 构建 Windows 内核沙箱启动器：用 Windows 自带的 csc.exe 编译成随包分发的 exe。
// 为什么不写 Go：Go 需要用户先装 Go 工具链，而 csc.exe 是 Windows 自带的（.NET Framework
// 编译器），零安装、零工具链依赖，CI 的 Windows runner 与普通用户机器上都现成可用。
//
// 用法：node scripts/build-sandbox-launcher.ts
// 产物：vendor/ti-sandbox/TiSandbox.exe（随包分发，见 electron-builder.yml 的 extraResources）
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'vendor', 'ti-sandbox');
const out = join(outDir, 'TiSandbox.exe');

// csc.exe 随 .NET Framework 装在系统目录里；64 位与 32 位各有一份，优先 64 位。
const compilers = [
  'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
];
const compiler = compilers.find((path) => existsSync(path));
if (!compiler) {
  console.error('找不到 csc.exe：Windows 自带的 .NET Framework 编译器不在预期位置。');
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
const build = spawnSync(
  compiler,
  [
    '/nologo',
    '/optimize+',
    '/platform:x64',
    '/target:exe',
    '/out:' + out,
    join(root, 'sandbox-launcher', 'TiSandbox.cs'),
  ],
  { encoding: 'utf8' },
);
if (build.status !== 0) {
  console.error(build.stdout, build.stderr);
  process.exit(1);
}

const bytes = readFileSync(out);
const digest = createHash('sha256').update(bytes).digest('hex');
console.log(`TiSandbox.exe  ${statSync(out).size} 字节  sha256=${digest.slice(0, 16)}…  ${digest}`);
