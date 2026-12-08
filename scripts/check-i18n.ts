// i18n 一致性检查：英文包与调用点对得上，占位符不漂，没有孤儿条目。
//
// 跑法：node scripts/check-i18n.ts（进本地门禁）。退出码非零＝有问题。
//
// 查三件事：
// 1. 占位符集合必须一致 —— 中文里的 {{count}} 英文里写成 {{coutn}} 会原样渲染出来。
// 2. 语言包里的每个键都要有人在用 —— 没人用的条目是死重量。
// 3. 调用点用了但包里没有的键：不算错（没翻的落回中文），只报数量。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { en } from '../src/shared/locales/en.ts';
import { moduleLevelTCalls } from './module-scope.ts';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
/** 渲染层与主进程都要扫：原生菜单的文案也在语言包里。 */
const sources = [path.join(root, 'src/renderer'), path.join(root, 'src/main')];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(target, out);
    else if (/\.tsx?$/.test(entry.name)) out.push(target);
  }
  return out;
}

/** t('key', '中文') 的调用点：只有这里能逐字比对占位符。 */
const usage = /(?<![A-Za-z0-9_])t\(\s*'((?:[^'\\]|\\.)*)'\s*,\s*'((?:[^'\\]|\\.)*)'/g;

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]!).sort();
}

const literal = new Map<string, string>();
let all = '';
for (const dir of sources) {
  for (const file of walk(dir)) {
    // 测试文件里的中文是断言与夹具，不是界面文案：不算漏译，也不进语言包。
    if (/\.(test|spec)\.tsx?$/.test(file)) continue;
    // 注释里的示例不算调用点（否则文档里的 t('key', '中文') 会被当成漏译）。
    const text = fs
      .readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    all += `\n${text}`;
    for (const match of text.matchAll(usage)) literal.set(match[1]!, match[2]!);
  }
}

const problems: string[] = [];
for (const [key, zh] of literal) {
  const translation = en[key];
  if (!translation) continue;
  const zhSlots = placeholders(zh);
  const enSlots = placeholders(translation);
  if (zhSlots.join(',') !== enSlots.join(','))
    problems.push(
      `${key}：占位符不一致（中文 ${zhSlots.join('/') || '无'}，英文 ${enSlots.join('/') || '无'}）`,
    );
}

// 键可能以字面量出现在定义处（labelKey），也可能由模板拼出（settings.section.${id}）——
// 两种都算「有人在用」，按源码里出现过这个键（或它的前缀）判断。
for (const key of Object.keys(en)) {
  if (all.includes(key)) continue;
  const prefix = key.slice(0, key.lastIndexOf('.') + 1);
  if (prefix && all.includes(prefix)) continue;
  problems.push(`${key}：语言包里有，源码里没人用`);
}

const untranslated = [...literal.keys()].filter((key) => !(key in en));

/**
 * 渲染层还剩多少行硬编码中文。
 *
 * 这是 i18n 覆盖率的真指标：t() 调用点带中文兜底不算「待翻译」，
 * 真正的缺口是那些直接写死在界面里的中文字面量。
 * 注释行不算（那是给维护者看的，不是界面文案）。
 */
const cjk = /[\u4e00-\u9fff]/;
/** t('key', '中文') 的中文兜底：整个调用从统计里剔掉（允许跨行，prettier 会折行）。 */
const tCall = /t\(\s*'(?:[^'\\]|\\.)*'\s*,\s*'(?:[^'\\]|\\.)*'\s*(?:,|\))/g;

function hardcodedCjkLines(): { total: number; byDirectory: Map<string, number> } {
  const byDirectory = new Map<string, number>();
  let total = 0;
  for (const file of walk(path.join(root, 'src/renderer'))) {
    // 测试文件里的中文是断言与夹具，不是界面文案，不算覆盖率。
    if (/\.(test|spec)\.tsx?$/.test(file) || file.includes(`${path.sep}__tests__${path.sep}`))
      continue;
    const relative = path.relative(path.join(root, 'src/renderer'), file);
    const directory = relative.split(path.sep).slice(0, 2).join('/');
    // 先把注释涂成空格（行数不变），再把 t() 调用整个抠掉，最后数剩下的中文行。
    // 按行剔除 t() 会被 prettier 的折行骗到：调用一断成两行，中文兜底就被算成硬编码。
    const text = fs
      .readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
      .replace(/^\s*\/\/.*$/gm, (line) => line.replace(/[^\n]/g, ' '))
      .replace(tCall, 't(');
    let count = 0;
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (cjk.test(trimmed)) count += 1;
    }
    if (count > 0) {
      total += count;
      byDirectory.set(directory, (byDirectory.get(directory) ?? 0) + count);
    }
  }
  return { total, byDirectory };
}

/**
 * 模块级 t()：模块常量在导入时定型，那时语言包还没加载 —— 切语言不跟着变。
 *
 * 作用域判定见 scripts/module-scope.ts。
 */
const moduleLevel = walk(path.join(root, 'src/renderer')).flatMap((file) => {
  if (/\.(test|spec)\.tsx?$/.test(file)) return [];
  return moduleLevelTCalls(fs.readFileSync(file, 'utf8')).map(
    (line) => `${path.relative(root, file)}:${line}`,
  );
});

/**
 * 硬编码中文行数上限。
 *
 * 门禁的意义是「不许再涨」：新文案可以先中文进来（英文字段还没补），
 * 但每做完一批翻译就把这个数调低，剩下的量一直掉。
 *
 * 统计口径：源码里还写死的中文行（不含注释与 t() 的中文兜底）。剩下的这些按设计留着中文：
 * 报错信息（给维护者看）、检索关键词与检索索引的条目标题（用户按中文找设置）、
 * labelKey 的兜底表、主进程写进数据的协议串（渲染层要靠它识别）、CJK 正则与法律文档的匹配串。
 * 也就是说：界面文案已经全部进了语言包，这个数只是「不许再涨」的闸门。
 * shortcut: 144 → 目标 0；每次批量翻译后改小这个数。
 * （144 = 143 + 语音转写那条报错信息；不是界面文案。）
 */
/**
 * 硬编码中文的预算（棘轮）。
 *
 * 新增「设备连接」分区在 search-index 的标签/摘要表里多了 2 行中文兜底（该表本来就是
 * 中文兜底集合，13 个分区都这么写），因此从 144 调到 146 —— 这是本节唯一放宽的地方，
 * 以后新增文案仍然必须走 t()。
 */
const MAX_HARDCODED_CJK_LINES = 146;

const { total: cjkLines, byDirectory } = hardcodedCjkLines();
console.log(
  `字面量调用点 ${literal.size} 个键，语言包 ${Object.keys(en).length} 条，未翻译 ${untranslated.length} 条`,
);
console.log(`渲染层硬编码中文 ${cjkLines} 行（上限 ${MAX_HARDCODED_CJK_LINES}）`);
const top = [...byDirectory.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
for (const [directory, count] of top) console.log(`  ${directory}：${count} 行`);
if (moduleLevel.length) {
  console.error('i18n 检查没过：模块级 t() 在导入时就定型了，切语言不跟着变。');
  for (const hit of moduleLevel) console.error(`  - ${hit}：改成 const x = () => ({ … })`);
  process.exit(1);
}
if (cjkLines > MAX_HARDCODED_CJK_LINES) {
  console.error(
    `i18n 检查没过：渲染层硬编码中文 ${cjkLines} 行，超过上限 ${MAX_HARDCODED_CJK_LINES} 行。` +
      '新增界面文案请走 t()，或先把上限调低。',
  );
  process.exit(1);
}
if (problems.length) {
  console.error('i18n 检查没过：');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log('i18n 检查通过');
