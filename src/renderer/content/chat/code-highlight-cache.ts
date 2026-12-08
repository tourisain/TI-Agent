import type { CodeHighlighterPlugin, HighlightOptions, HighlightResult } from '@streamdown/code';

/** 一行 token（shiki 的 ThemedToken）。 */
type TokenLine = HighlightResult['tokens'][number];
type Token = TokenLine[number];

/** 高亮结果缓存条数：聊天里同时存在的代码块就那么几个，几十条足够命中，内存也可控。 */
const CACHE_LIMIT = 48;

/**
 * 增量拼接时重新高亮的行数。
 *
 * 尾部单独高亮会丢掉上下文（跨行的注释、模板串会串色），所以留最后两行重算：
 * 倒数第二行用来对照 —— 它在上文里的配色与单独高亮一致，就说明这一行不依赖更早的
 * 上下文，拼出来的尾部才是对的；对不上就整块重算，宁可慢一点也不出错色。
 */
const KEEP_LINES = 2;

/** 每种语言/主题只留最近一块：流式追加时靠它接上。 */
const LATEST_LIMIT = 8;

/** 插入序即新旧序：取到就移到末尾，超出上限淘汰最旧的一条。 */
export class LruCache<K, V> {
  private readonly map = new Map<K, V>();

  constructor(private readonly limit: number) {}

  get(key: K): V | undefined {
    const value = this.map.get(key);
    if (value === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  set(key: K, value: V): void {
    this.map.delete(key);
    this.map.set(key, value);
    if (this.map.size > this.limit) {
      const oldest = this.map.keys().next();
      if (!oldest.done) this.map.delete(oldest.value);
    }
  }

  get size(): number {
    return this.map.size;
  }
}

/** 主题标识：对象主题只有名字可辨（与 @streamdown/code 内部取名一致）。 */
function themeName(theme: unknown): string {
  if (typeof theme === 'string') return theme;
  const name = (theme as { name?: string } | null)?.name;
  return name ?? 'custom';
}

/** 缓存键：同一段代码 + 同一语言 + 同一主题才可能命中。 */
export function highlightCacheKey(
  language: string,
  themes: readonly unknown[],
  code: string,
): string {
  return `${language}\u0000${themeName(themes[0])}\u0000${themeName(themes[1])}\u0000${code}`;
}

/** 从后往前数第 n 行的行首下标（n=1 是最后一行）；不足 n 行时返回 0。 */
export function lineStartOffset(code: string, linesFromEnd: number): number {
  let index = code.length;
  for (let count = 0; count < linesFromEnd; count += 1) {
    index = code.lastIndexOf('\n', index - 1);
    if (index < 0) return 0;
  }
  return index + 1;
}

/**
 * token 的样式签名：配色与字形。
 *
 * shiki 的 inline 结果里颜色不在 token.color 上，而在一段 htmlStyle 里
 * （color / --shiki-dark / 字体样式）。只比 color 会两边都是 undefined ——
 * 永远「一致」，那道安全网就形同虚设，串色了也发现不了。
 */
function styleOf(token: Token): string {
  const style = (token as { htmlStyle?: Record<string, string> }).htmlStyle;
  return JSON.stringify({
    color: token.color ?? style?.color ?? '',
    fontStyle: token.fontStyle ?? style?.['--shiki-dark-font-style'] ?? '',
    htmlStyle: style ?? null,
  });
}

/** 一行里相邻同色的 token 合成一段：shiki 可能把一段文本切成多个同色 token。 */
function lineRuns(line: TokenLine): { text: string; style: string }[] {
  const runs: { text: string; style: string }[] = [];
  for (const token of line) {
    const style = styleOf(token);
    const last = runs[runs.length - 1];
    if (last && last.style === style) last.text += token.content;
    else runs.push({ text: token.content, style });
  }
  return runs;
}

/** 两行的配色与切分是否一致：用来判断这一行是否依赖更早的上下文。 */
export function sameLineColors(a: TokenLine, b: TokenLine): boolean {
  const left = lineRuns(a);
  const right = lineRuns(b);
  if (left.length !== right.length) return false;
  return left.every((run, index) => {
    const other = right[index]!;
    return run.text === other.text && run.style === other.style;
  });
}

/** 上一块的高亮结果：流式追加时拿来接着拼。 */
export type HighlightState = { code: string; tokens: TokenLine[] };

/** 追加式增量的算式：尾部要重算的片段、要保留的前缀行数。 */
export type AppendPlan = { tail: string; keepLines: number; offset: number };

/**
 * 新代码是不是上一块的后续：是的话只算尾部那几行。
 *
 * 不是纯追加（改写、重排）或行数太少（对不上照）时返回 undefined，整块重算。
 */
export function planAppend(previous: HighlightState, code: string): AppendPlan | undefined {
  if (code.length <= previous.code.length) return undefined;
  if (!code.startsWith(previous.code)) return undefined;
  if (previous.tokens.length < KEEP_LINES) return undefined;
  const offset = lineStartOffset(previous.code, KEEP_LINES);
  return { tail: code.slice(offset), keepLines: previous.tokens.length - KEEP_LINES, offset };
}

/**
 * 把尾部拼回上一块：先对照倒数第二行，配色不一致说明这一行依赖更早的上下文，
 * 拼出来的尾巴会串色 —— 这种情况下放弃增量（返回 undefined），由调用方整块重算。
 */
export function mergeAppend(
  previous: HighlightState,
  plan: AppendPlan,
  tailResult: HighlightResult,
): HighlightResult | undefined {
  const tail = tailResult.tokens;
  if (plan.keepLines <= 0 || tail.length === 0) return undefined;
  // 重叠的每一行都得对得上，不能只比第一行：上下文若只影响最后一行（流式正好停在
  // 模板字符串中间就是这种），只比倒数第二行会放过一次错误的拼接。
  for (let index = 0; index < Math.min(KEEP_LINES, tail.length); index += 1) {
    const before = previous.tokens[previous.tokens.length - KEEP_LINES + index];
    if (!before || !sameLineColors(before, tail[index]!)) return undefined;
  }
  const shifted = tail.map((line) =>
    line.map((token) => ({ ...token, offset: token.offset + plan.offset })),
  );
  return { ...tailResult, tokens: [...previous.tokens.slice(0, plan.keepLines), ...shifted] };
}

/**
 * 给 shiki 插件套一层缓存与增量。
 *
 * - 缓存：同一段代码再渲染（重挂载、回滚、换主题后换回来）直接给上次的结果，
 *   不再重跑一遍高亮；条数有上限，长会话不会越攒越多。
 * - 增量：流式输出时新代码只是上一块的后续，只重算尾部几行，前面沿用上次的结果。
 *   拼接前会对照倒数第二行的配色，对不上就整块重算（宁可慢一点也不出错色）。
 */
export function createIncrementalHighlighter(base: CodeHighlighterPlugin): CodeHighlighterPlugin {
  const cache = new LruCache<string, HighlightResult>(CACHE_LIMIT);
  const latest = new LruCache<string, { seq: number; state: HighlightState }>(LATEST_LIMIT);
  let sequence = 0;

  function highlight(options: HighlightOptions, callback?: (result: HighlightResult) => void) {
    const { code, language, themes } = options;
    const key = highlightCacheKey(language, themes, code);
    const hit = cache.get(key);
    if (hit) return hit;

    const seq = (sequence += 1);
    const stateKey = `${language}\u0000${themeName(themes[0])}\u0000${themeName(themes[1])}`;
    const previous = latest.get(stateKey)?.state;
    const plan = previous ? planAppend(previous, code) : undefined;

    let delivered = false;
    const publish = (result: HighlightResult) => {
      if (delivered) return;
      delivered = true;
      cache.set(key, result);
      const current = latest.get(stateKey);
      if (!current || current.seq <= seq)
        latest.set(stateKey, { seq, state: { code, tokens: result.tokens } });
      // 已经有更新的请求在跑：这份是旧结果，别盖掉新的。
      if (current && current.seq > seq) return;
      callback?.(result);
    };

    if (!plan || !previous) {
      const result = base.highlight(options, publish);
      if (result) publish(result);
      return result;
    }

    // 增量：只重算尾部两行，前面的行沿用上次的结果。
    // settled 记住已算出的结果：底层高亮器命中缓存时同步给结果、miss 时回调给结果，
    // 两条路只能走一条，走了哪条都别再算一遍。
    let handled = false;
    let settled: HighlightResult | null = null;
    const handleTail = (tailResult: HighlightResult): HighlightResult | null => {
      if (handled) return settled;
      handled = true;
      const merged = mergeAppend(previous, plan, tailResult);
      if (merged) {
        publish(merged);
        settled = merged;
        return settled;
      }
      // 配色对不上：这一行依赖更早的上下文，尾部拼不得，整块重算。
      const full = base.highlight(options, publish);
      if (full) {
        publish(full);
        settled = full;
      }
      return settled;
    };

    const tail = base.highlight({ code: plan.tail, language, themes }, handleTail);
    if (!tail) return null;
    return handleTail(tail);
  }

  return {
    name: 'shiki',
    type: 'code-highlighter',
    getSupportedLanguages: () => base.getSupportedLanguages(),
    getThemes: () => base.getThemes(),
    supportsLanguage: (language) => base.supportsLanguage(language),
    highlight,
  };
}
