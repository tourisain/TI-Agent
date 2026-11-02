// i18n 批量扫描：按目录列出渲染层里硬编码的中文字面量，给出建议的 key。
//
// 方案第 22/23 条的做法是「按目录扫中文字面量 → 生成 key → 补语言包」：
// 这一步只负责把清单出全，剩下的翻译按目录一批批做。
//
// 两类文案都算：引号里的字符串（aria-label、placeholder、按钮文案…）
// 与 JSX 文本节点（<span>历史对话</span>）。
//
// 跑法：node scripts/i18n-scan.ts [路径片段]
//   不带参数：按目录汇总。
//   带片段：只列该目录（如 features/timetable）。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rendererRoot = path.join(root, 'src/renderer');
const filter = process.argv[2];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(target, out);
    else if (/\.tsx?$/.test(entry.name)) out.push(target);
  }
  return out;
}

const cjk = /[\u4e00-\u9fff]/;
/** t('key', '中文') 的中文兜底已经走语言包，不算缺口。 */
const tCall = /t\(\s*'(?:[^'\\]|\\.)*'\s*,\s*'(?:[^'\\]|\\.)*'\s*(?:,|\))/g;
/** 引号里的字符串。 */
const quoted = /'([^'\\\n]*)'|"([^"\\\n]*)"/g;

function isTestFile(file: string): boolean {
  return /\.(test|spec)\.tsx?$/.test(file) || file.includes(`${path.sep}__tests__${path.sep}`);
}

/** 建议的 key：目录 + 文本散列（中文没法转成可读拼音，用散列保证唯一且稳定）。 */
function suggestKey(directory: string, text: string): string {
  const hash = createHash('sha256').update(text).digest('hex').slice(0, 8);
  return `auto.${directory.replace(/\//g, '.')}.${hash}`;
}

const byDirectory = new Map<string, Map<string, number>>();

for (const file of walk(rendererRoot)) {
  if (isTestFile(file)) continue;
  const relative = path.relative(root, file).replace(/\\/g, '/');
  if (filter && !relative.includes(filter)) continue;
  const directory = path.relative(rendererRoot, file).split(path.sep).slice(0, 2).join('/');
  const counts = byDirectory.get(directory) ?? new Map<string, number>();
  byDirectory.set(directory, counts);
  const add = (value: string) => {
    const text = value.trim();
    if (!text || !cjk.test(text)) return;
    counts.set(text, (counts.get(text) ?? 0) + 1);
  };
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('//') || line.startsWith('*') || line.startsWith('/*')) continue;
    const withoutT = line.replace(tCall, '');
    // 引号里的字符串。
    for (const match of withoutT.matchAll(quoted)) add(match[1] ?? match[2] ?? '');
    // 去掉引号内容后剩下的中文就是 JSX 文本节点。
    add(withoutT.replace(quoted, ' '));
  }
}

let total = 0;
for (const [directory, counts] of [...byDirectory.entries()].sort()) {
  const entries = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  if (!entries.length) continue;
  total += entries.length;
  console.log(`\n## ${directory}（${entries.length} 条）`);
  for (const [value, count] of entries) {
    console.log(`  ${String(count).padStart(3)}  ${suggestKey(directory, value)}  ${value}`);
  }
}
console.log(`\n合计 ${total} 条字面量`);
