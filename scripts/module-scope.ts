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
  /** pending 来自箭头函数（=>）：它的 { 无论在哪一层都是函数体。 */
  let pendingArrow = false;
  /** 当前括号嵌套深度：参数里的类型标注处在括号里。 */
  let parenDepth = 0;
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
      pendingArrow = true;
      index += 2;
      continue;
    }
    if (char === '(') {
      parenDepth += 1;
      index += 1;
      continue;
    }
    if (char === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      index += 1;
      continue;
    }
    if (
      char === 'f' &&
      text.startsWith('function', index) &&
      !/[\w$]/.test(text[index - 1] ?? '') &&
      !/[\w$]/.test(text[index + 8] ?? '')
    ) {
      pending = 'function';
      pendingArrow = false;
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
      pendingArrow = false;
      index += 5;
      continue;
    }
    if (char === '{') {
      // 函数体 / 类体 / 普通块：靠前面的关键字与括号位置分辨。
      // 参数里的类型标注（function f(a: { x: number })）是普通块 —— 它不能吃掉 function 标记，
      // 否则真正的函数体会被当成普通块，函数体里的 t() 就被误判成模块级。
      const previous = previousNonSpace(text, index);
      let kind: string;
      let keepPending = false;
      if (pending === 'class') kind = 'class';
      else if (pending === 'function') {
        // 箭头函数的 { 无论在哪一层都是函数体；
        // 普通函数的参数里（类型标注、解构默认值）也在函数里 —— 调用时才求值，不是导入时。
        kind = 'function';
        // 类型标注（前面是 : , = (）不算函数体：真正的函数体在它后面，标记得留着。
        if (!pendingArrow && ':,=('.includes(previous)) keepPending = true;
      } else kind = previous === ')' ? 'function' : 'other';
      scopes.push(kind);
      if (!keepPending) {
        pending = null;
        pendingArrow = false;
      }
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
      // 只在箭头表达式结束时清 pending：普通函数的返回类型标注里也有分号，
      // 那时 function 标记还得留着（真正的函数体在后面）。
      if (pendingArrow) {
        pending = null;
        pendingArrow = false;
      }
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
