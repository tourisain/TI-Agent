/**
 * Shell 词法分析：把一条命令切成「词」，并从中挑出像绝对路径的片段。
 *
 * 为什么不能按空格硬切：带空格的路径（`C:\Program Files\…`）按空格切会把
 * `C:\Program` 当成一个路径，判成越界 —— 本该放行的命令被拦下来。
 *
 * 零依赖：自己按 shell 的词法处理引号与转义，不引第三方包。
 */

/** 一个词：还原后的文本，以及它是否被引号包过。 */
export interface ShellWord {
  text: string;
  /** 词里出现过引号（引号内的空格属于路径，不能按空格切）。 */
  quoted: boolean;
}

/**
 * 把命令按 shell 词法切成词。
 *
 * 处理：单引号（里面一切字面量）、双引号（`\` 只转义 `"` `\` `$` 反引号与换行）、
 * 引号外的反斜杠转义、空白分词。不做变量展开与命令替换 —— 判路径不需要，
 * 而且展开后的路径我们无从得知。
 */
export function shellWords(command: string): ShellWord[] {
  const words: ShellWord[] = [];
  let current = '';
  let started = false;
  let quoted = false;
  const push = () => {
    if (!started) return;
    words.push({ text: current, quoted });
    current = '';
    started = false;
    quoted = false;
  };

  for (let index = 0; index < command.length; index += 1) {
    const char = command[index]!;
    if (char === '\\') {
      const next = command[index + 1];
      if (next === undefined) {
        current += '\\';
        started = true;
        continue;
      }
      current += next;
      started = true;
      index += 1;
      continue;
    }
    if (char === "'") {
      started = true;
      quoted = true;
      index += 1;
      while (index < command.length && command[index] !== "'") {
        current += command[index];
        index += 1;
      }
      continue;
    }
    if (char === '"') {
      started = true;
      quoted = true;
      index += 1;
      while (index < command.length && command[index] !== '"') {
        const inner = command[index]!;
        if (inner === '\\') {
          const next = command[index + 1];
          // 双引号里只有这几个字符能被反斜杠转义。
          if (next !== undefined && '"\\$`\n'.includes(next)) {
            if (next !== '\n') current += next;
            index += 2; // 跳过反斜杠与被转义的那个字符
            continue;
          }
        }
        current += inner;
        index += 1;
      }
      continue;
    }
    if (/\s/.test(char)) {
      push();
      continue;
    }
    current += char;
    started = true;
  }
  push();
  return words;
}

/**
 * 有没有没闭合的引号。
 *
 * 没闭合时 shellWords 会把余下全文吃进同一个词 —— 路径边界判定因此静默失效
 * （绝对路径被粘进一个「看起来不像路径」的词，就像没有越界路径一样）。
 * 这种命令要单独认出来：看不懂的命令不能当成安全的。
 */
export function hasUnterminatedQuote(command: string): boolean {
  let index = 0;
  while (index < command.length) {
    const char = command[index]!;
    if (char === '\\') {
      index += 2;
      continue;
    }
    if (char === "'") {
      const end = command.indexOf("'", index + 1);
      if (end < 0) return true;
      index = end + 1;
      continue;
    }
    if (char === '"') {
      let cursor = index + 1;
      let closed = false;
      while (cursor < command.length) {
        const inner = command[cursor]!;
        if (inner === '\\') {
          cursor += 2;
          continue;
        }
        if (inner === '"') {
          closed = true;
          break;
        }
        cursor += 1;
      }
      if (!closed) return true;
      index = cursor + 1;
      continue;
    }
    index += 1;
  }
  return false;
}

/** 像绝对路径的写法：盘符、UNC、POSIX 根。 */
function looksAbsolute(value: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(value) || /^\\\\/.test(value) || value.startsWith('/');
}

/** 重定向前缀（`>` `>>` `<` `2>` `&>` `|`）：前缀之后才是路径。 */
const REDIRECT = /^(?:\d*>&?|\d*<|&|>|\|)+/;

/**
 * 从一个词里挑出可能的路径。
 *
 * - `--output=/abs/path` → 取等号后的值：那是参数值，要判归属。
 * - `PATH=/usr/bin` → 是环境变量赋值，不是文件访问，不算路径（否则 `export PATH=…` 会被误拦）。
 * - `>/abs/path` → 去掉重定向前缀再判。
 */
export function relativePathCandidates(word: ShellWord): string[] {
  const text = word.text.replace(REDIRECT, '');
  if (!text || text.startsWith('-') || looksAbsolute(text)) return [];
  // 环境变量赋值（PATH=/x）不是文件访问。
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(text)) return [];
  // 只认带分隔符或 . / .. 的词：--oneline、1.5、URL 这些不是路径，
  // 逐个 resolve 会把正常命令误判成越界。
  return /[\\/]/.test(text) || /^\.\.?$/.test(text) ? [text] : [];
}

export function pathCandidates(word: ShellWord): string[] {
  const text = word.text;
  const equals = text.indexOf('=');
  if (equals > 0) {
    const left = text.slice(0, equals);
    const right = text.slice(equals + 1);
    if (/^-{1,2}[A-Za-z0-9][A-Za-z0-9-]*$/.test(left) && looksAbsolute(right)) return [right];
    return [];
  }
  const withoutRedirect = text.replace(REDIRECT, '');
  if (withoutRedirect !== text && looksAbsolute(withoutRedirect)) return [withoutRedirect];
  if (looksAbsolute(text)) return [text];
  return [];
}
