// 把 scripts/<name>.ts 打成 CJS 放进 .tools/，再用 Electron 运行。
// 用法：node scripts/run-ts-smoke.ts workspace-smoke | remote-smoke | runtime-smoke
import { build } from 'vite';
import { builtinModules, createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

interface SmokeConfig {
  external: (string | RegExp)[];
  timeout: number;
  minify?: boolean;
  /** 用纯 node 跑（electron 换成最小桩）：不需要图形环境，CI 与无头机器上更稳。 */
  runner?: 'node';
}

const smokes: Record<string, SmokeConfig> = {
  'document-runtime-smoke': { external: [], timeout: 600000, minify: false },
  'runtime-smoke': {
    external: ['node-pty', /^@earendil-works\//],
    timeout: 45000,
    minify: false,
  },
  'workspace-smoke': { external: [], timeout: 60000 },
  'remote-smoke': {
    external: [
      // 原生模块必须留在 node_modules：打进 bundle 后 node-pty 找不到自己的 prebuilds。
      'node-pty',
      '@earendil-works/pi-coding-agent',
    ],
    timeout: 180000,
    // 冒烟失败时要看真实函数名，压缩过的堆栈只有 a/b/e。
    minify: false,
  },
  // 缓存命中率实测：要连真实服务商，Pi 的包必须整个留在 node_modules，
  // 否则 pi-ai 会被打进 bundle 出现两份副本。
  'cache-probe': {
    external: ['node-pty', /^@earendil-works\//],
    timeout: 300000,
    minify: false,
  },
  // 沙箱自检：不连模型，但要真跑 Pi 的 bash 工具，Pi 的包同样不能打进 bundle。
  'sandbox-probe': {
    external: ['node-pty', /^@earendil-works\//],
    timeout: 120000,
    minify: false,
  },
  // 仓库加载压测：临时造一个大仓库，测清单、索引与目录快照的耗时。
  'repo-probe': {
    external: ['node-pty', /^@earendil-works\//],
    timeout: 300000,
    minify: false,
    runner: 'node',
  },
};

const name = process.argv[2] ?? '';
const smoke = smokes[name];
if (!smoke) {
  console.error(`未知冒烟：${name}（可选 ${Object.keys(smokes).join(' / ')}）`);
  process.exit(1);
}

await build({
  configFile: false,
  envDir: false,
  build: {
    target: 'node24',
    outDir: '.tools',
    emptyOutDir: false,
    ...(smoke.minify === false ? { minify: false } : {}),
    lib: {
      entry: `scripts/${name}.ts`,
      formats: ['cjs'],
      fileName: () => `${name}.cjs`,
    },
    rolldownOptions: {
      external: ['electron', 'better-sqlite3', ...smoke.external, ...builtinModules, /^node:/],
    },
  },
});
const require = createRequire(import.meta.url);
// 冒烟脚本自己的参数从第三个开始透传（如压测的文件数）。
// 关掉 GPU：探针只在主进程里跑命令，用不着图形栈，缺图形环境时它反而会卡住。
const args = [`.tools/${name}.cjs`, '--disable-gpu', ...process.argv.slice(3)];
const result =
  smoke.runner === 'node'
    ? spawnSync(
        process.execPath,
        [
          join(root, 'scripts', 'node-probe-loader.cjs'),
          `.tools/${name}.cjs`,
          ...process.argv.slice(3),
        ],
        {
          stdio: 'inherit',
          timeout: smoke.timeout,
          // 探针的参数从环境变量拿：加载器会占掉 argv 的前两个位置。
          env: { ...process.env, TI_PROBE_ARGS: JSON.stringify(process.argv.slice(3)) },
        },
      )
    : spawnSync(require('electron') as string, args, {
        stdio: 'inherit',
        timeout: smoke.timeout,
      });
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
