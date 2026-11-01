// 打包后混淆 JS：让逆向从「读源码」变成「读混淆产物」。
//
// 分两档，理由不同：
// - 主进程 / 预加载 / worker：主进程是产品的核心（会话、密钥、更新通道），给最强的一档
//   （含控制流扁平化与死代码注入）。
// - 渲染层：只混淆**我们自己写的 chunk**。判断依据是打包时生成的 sourcemap：map 的
//   sources 里出现非 node_modules 的路径，就说明这个 chunk 含我们自己的代码。第三方库
//   （Monaco、ECharts、Codemirror、shiki…）不碰 —— 它们是公开代码，混淆没有收益，却可能
//   弄坏某些库的运行时行为。渲染层入口 2.4MB，混淆后体积会涨几倍，所以不开控制流扁平化
//   —— 那是最容易改坏语义、也最影响启动耗时的一档。
//
// map 是全量源码，随包发出去等于发源码：用完立刻删，删不干净就报错；打包侧另有排除兜底。
//
// 刻意关掉的开关：调试保护（debugProtection）与自校验（selfDefending）。它们会改写运行
// 语义：自校验与热更新尤其容易互相打脸（补丁装上去就自毁），调试保护误判时会把程序卡死。
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import JavaScriptObfuscator from 'javascript-obfuscator';

/** 主进程这一档：最强。 */
const STRONG = {
  compact: true,
  controlFlowFlattening: true,
  controlFlowFlatteningThreshold: 0.75,
  deadCodeInjection: true,
  debugProtection: false,
  selfDefending: false,
  stringArray: true,
  stringArrayThreshold: 1,
  stringArrayCallsWrapper: true,
  rotateStringArray: true,
  splitStrings: true,
  numbersToExpressions: true,
  identifierNamesGenerator: 'hexadecimal',
  // 全局名不能动：require、process 这些改了直接起不来。
  renameGlobals: false,
} as const;

/** 渲染层这一档：同样的字符串/数字处理，不做控制流扁平化（体积与启动代价太大）。 */
const RENDERER = {
  ...STRONG,
  controlFlowFlattening: false,
  deadCodeInjection: false,
} as const;

/** out/ 下要混淆的目录；渲染层不在其中（它按 chunk 单独挑）。 */
const TARGETS = ['out/main', 'out/preload', 'out/worker'];

function jsFiles(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) found.push(...jsFiles(path));
    else if (/\.(c?js|mjs)$/.test(entry)) found.push(path);
  }
  return found;
}

/** 渲染层：含我们自己源码的 chunk 文件 + 全部待删的 map。 */
function rendererPlan(): { files: string[]; maps: string[] } {
  const assets = join('out', 'renderer', 'assets');
  const maps = existsSync(assets) ? readdirSync(assets).filter((f) => f.endsWith('.map')) : [];
  const files = new Set<string>();
  for (const map of maps) {
    if (!map.endsWith('.js.map')) continue;
    const data = JSON.parse(readFileSync(join(assets, map), 'utf8')) as { sources?: string[] };
    const ours = (data.sources ?? []).some((source) => !source.includes('node_modules'));
    if (ours) files.add(join(assets, map.slice(0, -'.map'.length)));
  }
  return { files: [...files], maps: maps.map((m) => join(assets, m)) };
}

/** map 删了，尾注留着只会误导调试器。 */
function stripSourceMapComment(code: string): string {
  return code.replace(/\n?\/\/# sourceMappingURL=.*$/, '');
}

let count = 0;
for (const target of TARGETS) {
  let files: string[];
  try {
    files = jsFiles(target);
  } catch {
    continue; // 这个产物不存在（比如没起 worker）：跳过。
  }
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    const result = JavaScriptObfuscator.obfuscate(source, STRONG);
    writeFileSync(file, result.getObfuscatedCode(), 'utf8');
    count += 1;
  }
}

const plan = rendererPlan();
let rendererCount = 0;
for (const file of plan.files) {
  if (!existsSync(file)) continue;
  const source = stripSourceMapComment(readFileSync(file, 'utf8'));
  const result = JavaScriptObfuscator.obfuscate(source, RENDERER);
  writeFileSync(file, result.getObfuscatedCode(), 'utf8');
  rendererCount += 1;
}
// 没混淆的 chunk 也把尾注去掉：map 已经删了。
for (const entry of readdirSync(join('out', 'renderer', 'assets'))) {
  if (!entry.endsWith('.js')) continue;
  const file = join('out', 'renderer', 'assets', entry);
  const source = readFileSync(file, 'utf8');
  const stripped = stripSourceMapComment(source);
  if (stripped !== source) writeFileSync(file, stripped, 'utf8');
}

// map 必须删干净：留着就是全量源码。
for (const map of plan.maps) rmSync(map, { force: true });
const leftover = existsSync(join('out', 'renderer', 'assets'))
  ? readdirSync(join('out', 'renderer', 'assets')).filter((f) => f.endsWith('.map'))
  : [];
if (leftover.length > 0) throw new Error(`还有 map 没删掉：${leftover.slice(0, 5).join(', ')}`);

console.log(`已混淆 ${count} 个主进程/预加载脚本、${rendererCount} 个渲染层 chunk`);
