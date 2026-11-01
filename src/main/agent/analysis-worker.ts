/**
 * 代码分析 worker：纯 JS 的符号抽取与标识符收集。
 *
 * 为什么要单独一个线程：主进程同时是 UI 线程与进程协调者，大仓库的批量扫描放进来
 * 会把界面卡住（Electron 官方明确：阻塞 main 会冻结整个应用）。这里是纯计算、
 * 不碰原生模块，正好落在 Node 官方给 worker_threads 的适用边界里。
 *
 * 只传**路径**不传内容：文件内容的结构化克隆开销远大于扫描本身（实测慢 60 倍），
 * 所以让 worker 自己读文件。
 */
import { readFileSync } from 'node:fs';
import { parentPort } from 'node:worker_threads';
import {
  IDENTIFIER_LIKE,
  LANGUAGE_BY_EXTENSION,
  STOP_WORDS,
  SYMBOL_PATTERNS,
  TOKENS_PER_FILE,
} from './analysis-rules';

export interface AnalysisItem {
  file: string;
  /** 文件的绝对路径：worker 自己读。 */
  path: string;
}

export interface AnalysisResult {
  file: string;
  symbols: string[];
  tokens: string[];
}

/** 从一行里取出符号名（不同语言的捕获组位置不同，取第一个非空的）。 */
function symbolOf(line: string, pattern: RegExp): string | null {
  const match = pattern.exec(line);
  if (!match) return null;
  for (const group of match.slice(1)) if (group) return group;
  return null;
}

/** 抽一个文件的符号与标识符。 */
export function analyze(item: AnalysisItem): AnalysisResult {
  const extension = item.file.split('.').pop()?.toLowerCase() ?? '';
  const language = LANGUAGE_BY_EXTENSION[extension];
  if (!language) return { file: item.file, symbols: [], tokens: [] };
  let content: string;
  try {
    content = readFileSync(item.path, 'utf8');
  } catch {
    return { file: item.file, symbols: [], tokens: [] };
  }
  const symbols: string[] = [];
  const tokens = new Set<string>();
  for (const line of content.split('\n')) {
    const name = symbolOf(line, SYMBOL_PATTERNS[language]!);
    if (name && !symbols.includes(name)) symbols.push(name);
    for (const token of line.match(/[A-Za-z_$][\w$]{2,}/g) ?? []) {
      if (tokens.size >= TOKENS_PER_FILE) break;
      if (STOP_WORDS.has(token)) continue;
      if (!IDENTIFIER_LIKE.test(token)) continue;
      tokens.add(token);
    }
  }
  return { file: item.file, symbols, tokens: [...tokens] };
}

if (parentPort)
  parentPort.on('message', (message: { id: number; items: AnalysisItem[] }) => {
    parentPort!.postMessage({ id: message.id, results: message.items.map(analyze) });
  });
