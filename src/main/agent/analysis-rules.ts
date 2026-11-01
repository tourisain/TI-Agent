/**
 * 代码分析的规则表：符号抽取与标识符筛选。
 *
 * 单独成文件是因为主进程与 worker 都要用：规则必须只有一份，
 * 不然两边抽出来的符号对不上，检索就会漏。
 */

/** 一个文件最多记多少个标识符：够找关联，又不至于把索引撑大。 */
export const TOKENS_PER_FILE = 120;

/** 扩展名 → 语言键（决定用哪套符号规则）。 */
export const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ts: 'ts',
  tsx: 'ts',
  js: 'ts',
  jsx: 'ts',
  mjs: 'ts',
  cjs: 'ts',
  py: 'py',
  go: 'go',
  rs: 'rs',
  java: 'java',
  cs: 'cs',
  rb: 'rb',
  php: 'php',
};

/** 行级符号抽取：类、函数、接口、顶层常量。够模型定位「哪个文件里有什么」即可。 */
export const SYMBOL_PATTERNS: Record<string, RegExp> = {
  ts: /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(?:async\s+)?(?:class|function|interface|type|enum)\s+([A-Za-z_$][\w$]*)|^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/,
  py: /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)|^\s*class\s+([A-Za-z_]\w*)/,
  go: /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)|^type\s+([A-Za-z_]\w*)/,
  rs: /^\s*(?:pub\s+)?(?:fn|struct|enum|trait|impl)\s+([A-Za-z_]\w*)/,
  java: /^\s*(?:public|private|protected)?\s*(?:static\s+)?(?:final\s+)?(?:class|interface|enum|record)\s+([A-Za-z_]\w*)/,
  cs: /^\s*(?:public|private|protected|internal)?\s*(?:static\s+)?(?:partial\s+)?(?:class|interface|struct|enum|record)\s+([A-Za-z_]\w*)/,
  rb: /^\s*(?:class|module|def)\s+([A-Za-z_]\w*)/,
  php: /^\s*(?:abstract\s+|final\s+)?(?:class|interface|trait|function)\s+([A-Za-z_]\w*)/,
};

/** 标识符形状：PascalCase、camelCase、snake_case 或 $ 前缀 —— 纯小写英文词不算。 */
export const IDENTIFIER_LIKE =
  /^(?:[A-Z][A-Za-z0-9]*|[a-z][A-Za-z0-9]*[A-Z][A-Za-z0-9]*|[a-z][A-Za-z0-9]*_[A-Za-z0-9_]*|\$[A-Za-z_][\w$]*)$/;

/** 常见词不算标识符（英文虚词在源码里太常见，记进去只会污染倒排表）。 */
export const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'not',
  'with',
  'this',
  'that',
  'from',
  'return',
  'const',
  'let',
  'var',
  'function',
  'class',
  'import',
  'export',
  'default',
  'async',
  'await',
  'try',
  'catch',
  'throw',
  'new',
  'null',
  'true',
  'false',
  'void',
  'int',
  'str',
  'bool',
  'def',
  'self',
  'super',
  'pass',
  'type',
  'interface',
  'struct',
  'enum',
  'public',
  'private',
  'static',
  'void',
  'if',
  'else',
  'for',
  'while',
  'switch',
  'case',
  'break',
  'continue',
  'return',
  'print',
  'log',
  'get',
  'set',
]);
