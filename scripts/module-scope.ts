/**
 * 找出在模块顶层求值的 t() 调用。
 *
 * 模块常量在导入时定型，那时语言包还没加载 —— 切语言不跟着变，
 * 所以模块级的文案表必须写成惰性求值（const x = () => ({ … })）。
 *
 * 判定看作用域：t() 不在任何函数体里，就是在导入时求值的。
 */

/**
 * t( 前面不能是标识符的一部分或点：
 * function t( 是声明，DateTimeFormat( 与 foo.t( 是别的函数 —— 都不是模块级的 t()。
 */
function isCallSite(text: string, index: number): boolean {
  // 标识符的一部分：DateTimeFormat(
  let cursor = index - 1;
  while (cursor >= 0 && /[\w$]/.test(text[cursor]!)) cursor -= 1;
  if (cursor !== index - 1) return false;
  // 方法调用：foo.t(
  if (cursor >= 0 && text[cursor] === '.') return false;
  // 函数声明：function t(
  let word = cursor;
  while (word >= 0 && /\s/.test(text[word]!)) word -= 1;
  const end = word + 1;
  while (word >= 0 && /[\w$]/.test(text[word]!)) word -= 1;
  return text.slice(word + 1, end) !== 'function';
}

/** 往前找第一个不是空白的字符。 */
function previousNonSpace(text: string, index: number): string {
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const char = text[cursor]!;
    if (!/\s/.test(char)) return char;
  }
  return '';
}

export function moduleLevelTCalls(text: string): number[] {
  const hits: number[] = [];
  /** 花括号的作用域栈：'function' | 'class' | 'other'。 */
  const scopes: string[] = [];
  /** 代码与模板字面量交错：模板里的 ${…} 是代码，模板正文是文本。 */
  const contexts: { kind: 'code' | 'template'; braces: number; arrow: number }[] = [
    { kind: 'code', braces: 0, arrow: -1 },
  ];
  /** 下一个 { 是函数体还是类体。 */
  let pending: 'function' | 'class' | null = null;
  let line = 1;
  let index = 0;

  const inFunction = () => scopes.includes('function') || contexts.some((c) => c.arrow >= 0);

  while (index < text.length) {
    const char = text[index]!;
    const context = contexts[contexts.length - 1]!;

    if (context.kind === 'template') {
      if (char === '\\') {
        index += 2;
        continue;
      }
      if (char === '`') {
        contexts.pop();
        index += 1;
        continue;
      }
      if (char === '$' && text[index + 1] === '{') {
        contexts.push({ kind: 'code', braces: 0, arrow: -1 });
        index += 2;
        continue;
      }
      if (char === '\n') line += 1;
      index += 1;
      continue;
    }

    if (char === '/' && text[index + 1] === '/') {
      while (index < text.length && text[index] !== '\n') index += 1;
      continue;
    }
    if (char === '/' && text[index + 1] === '*') {
      index += 2;
      while (index < text.length && !(text[index] === '*' && text[index + 1] === '/')) {
        if (text[index] === '\n') line += 1;
        index += 1;
      }
      index += 2;
      continue;
    }
    if (char === "'" || char === '"') {
      index += 1;
      while (index < text.length && text[index] !== char) {
        if (text[index] === '\\') index += 1;
        else if (text[index] === '\n') line += 1;
        index += 1;
      }
      index += 1;
      continue;
    }
    if (char === '`') {
      contexts.push({ kind: 'template', braces: 0, arrow: -1 });
      index += 1;
      continue;
    }
    if (char === '=' && text[index + 1] === '>') {
      context.arrow = context.braces;
      pending = 'function';
      index += 2;
      continue;
    }
    if (
      char === 'f' &&
      text.startsWith('function', index) &&
      !/[\w$]/.test(text[index - 1] ?? '') &&
      !/[\w$]/.test(text[index + 8] ?? '')
    ) {
      pending = 'function';
      index += 8;
      continue;
    }
    if (
      char === 'c' &&
      text.startsWith('class', index) &&
      !/[\w$]/.test(text[index - 1] ?? '') &&
      !/[\w$]/.test(text[index + 5] ?? '')
    ) {
      pending = 'class';
      index += 5;
      continue;
    }
    if (char === '{') {
      // 跟在 ) 后面的是函数体：方法、取值器、函数定义。类体由 class 关键字单独标出。
      const previous = previousNonSpace(text, index);
      const kind = pending ?? (previous === ')' ? 'function' : 'other');
      scopes.push(kind);
      pending = null;
      context.braces += 1;
      index += 1;
      continue;
    }
    if (char === '}') {
      if (context.braces === 0) {
        // 结束模板里的 ${…}：回到模板正文。顶层多出来的 } 忽略。
        if (contexts.length > 1) contexts.pop();
        index += 1;
        continue;
      }
      context.braces -= 1;
      scopes.pop();
      if (context.arrow >= 0 && context.braces < context.arrow) context.arrow = -1;
      index += 1;
      continue;
    }
    if (char === ';') {
      if (context.arrow === context.braces) context.arrow = -1;
      pending = null;
      index += 1;
      continue;
    }
    if (char === 't' && text[index + 1] === '(' && isCallSite(text, index)) {
      if (!inFunction()) hits.push(line);
      index += 2;
      continue;
    }
    if (char === '\n') line += 1;
    index += 1;
  }
  return hits;
}
