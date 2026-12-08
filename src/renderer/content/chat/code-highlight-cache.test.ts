// 聊天代码块的增量高亮：缓存命中、流式追加只重算尾部、配色对不上时整块回退。
import ayuDark from '@shikijs/themes/ayu-dark';
import {
  createCodePlugin,
  type CodeHighlighterPlugin,
  type HighlightOptions,
  type HighlightResult,
} from '@streamdown/code';
import { describe, expect, it } from 'vitest';
import {
  createIncrementalHighlighter,
  highlightCacheKey,
  lineStartOffset,
  LruCache,
  mergeAppend,
  planAppend,
  sameLineColors,
  type HighlightState,
} from './code-highlight-cache';

const realThemes = [ayuDark, ayuDark] as [typeof ayuDark, typeof ayuDark];

function highlight(
  plugin: ReturnType<typeof createIncrementalHighlighter>,
  code: string,
): Promise<HighlightResult> {
  return new Promise((resolve) => {
    const result = plugin.highlight({ code, language: 'javascript', themes: realThemes }, resolve);
    if (result) resolve(result);
  });
}

/** 逐字符追加，模拟流式输出。 */
async function stream(plugin: ReturnType<typeof createIncrementalHighlighter>, code: string) {
  let acc = '';
  let last: HighlightResult | undefined;
  for (const ch of code) {
    acc += ch;
    last = await highlight(plugin, acc);
  }
  return last!;
}

type TokenLine = HighlightResult['tokens'][number];

function token(content: string, color: string, offset = 0): TokenLine {
  return [{ content, offset, color }];
}

/** 假的高亮器：按行给色。整块代码带 STATE 标记时每行都算「上下文里」，
 *  单独高亮尾部时颜色就不同 —— 用来模拟跨行上下文对配色的影响。 */
function createFakeBase() {
  const calls: string[] = [];
  const base: CodeHighlighterPlugin = {
    name: 'shiki',
    type: 'code-highlighter',
    getSupportedLanguages: () => ['javascript'],
    getThemes: () => ['github-light', 'github-dark'],
    supportsLanguage: () => true,
    highlight: (options, callback) => {
      calls.push(options.code);
      const inContext = options.code.includes('STATE');
      let offset = 0;
      const tokens = options.code.split('\n').map((text) => {
        const line = [{ content: text, offset, color: inContext ? 'context' : 'plain' }];
        offset += text.length + 1;
        return line;
      });
      const result = { tokens } as unknown as HighlightResult;
      callback?.(result);
      return result;
    },
  };
  return { base, calls };
}

const options: HighlightOptions = {
  code: 'a\nb\nc',
  language: 'javascript',
  themes: ['github-light', 'github-dark'],
};

it('行首下标：从后往前数第几行', () => {
  expect(lineStartOffset('a\nb\nc', 1)).toBe(4);
  expect(lineStartOffset('a\nb\nc', 2)).toBe(2);
  expect(lineStartOffset('a\nb\nc', 3)).toBe(0);
  expect(lineStartOffset('abc', 1)).toBe(0);
});

it('配色对照：相邻同色 token 视作一段', () => {
  expect(sameLineColors(token('a', 'x'), token('a', 'x'))).toBe(true);
  expect(sameLineColors(token('a', 'x'), token('a', 'y'))).toBe(false);
  expect(
    sameLineColors(
      [
        { content: 'a', offset: 0, color: 'x' },
        { content: 'b', offset: 1, color: 'x' },
      ],
      token('ab', 'x'),
    ),
  ).toBe(true);
});

it('追加式增量：不是纯追加就不走增量', () => {
  const previous: HighlightState = {
    code: 'a\nb\nc',
    tokens: [token('a', 'x'), token('b', 'y'), token('c', 'z')],
  };
  expect(planAppend(previous, 'a\nb\nc')).toBeUndefined();
  expect(planAppend(previous, 'x\nb\nc')).toBeUndefined();
  expect(planAppend(previous, 'a\nb\nc\nd')).toEqual({
    tail: 'b\nc\nd',
    keepLines: 1,
    offset: 2,
  });
});

it('拼接：配色对不上就放弃增量，对得上就把尾部接上', () => {
  const previous: HighlightState = {
    code: 'a\nb\nc',
    tokens: [token('a', 'x'), token('b', 'y'), token('c', 'z')],
  };
  const plan = { tail: 'b\nc\nd', keepLines: 1, offset: 2 };
  expect(
    mergeAppend(previous, plan, { tokens: [token('b', 'q')] } as HighlightResult),
  ).toBeUndefined();

  const merged = mergeAppend(previous, plan, {
    tokens: [token('b', 'y', 2), token('c', 'z', 4), token('d', 'w', 6)],
  } as unknown as HighlightResult);
  expect(merged?.tokens).toHaveLength(4);
  expect(merged?.tokens[0]?.[0]?.content).toBe('a');
  expect(merged?.tokens[3]?.[0]).toEqual({ content: 'd', offset: 8, color: 'w' });
});

it('缓存键：语言或主题不同就不算命中', () => {
  const themes = ['github-light', 'github-dark'];
  expect(highlightCacheKey('js', themes, 'a')).toBe(highlightCacheKey('js', themes, 'a'));
  expect(highlightCacheKey('js', themes, 'a')).not.toBe(highlightCacheKey('ts', themes, 'a'));
  expect(highlightCacheKey('js', themes, 'a')).not.toBe(
    highlightCacheKey('js', ['dark-a', 'dark-b'], 'a'),
  );
});

it('缓存有上限：超出的旧条目被淘汰', () => {
  const cache = new LruCache<string, number>(2);
  cache.set('a', 1);
  cache.set('b', 2);
  cache.get('a');
  cache.set('c', 3);
  expect(cache.get('b')).toBeUndefined();
  expect(cache.get('a')).toBe(1);
  expect(cache.size).toBe(2);
});

it('真 shiki：增量拼出来的结果与整块高亮一致', async () => {
  const plugin = createIncrementalHighlighter(createCodePlugin({ themes: realThemes }));
  const code = [
    'function greet(name) {',
    '  // 打招呼',
    '  const message = `你好，${name}`;',
    '  return message;',
    '}',
  ].join('\n');

  const full = await highlight(plugin, code);
  const streamed = await stream(plugin, code);
  expect(streamed.tokens).toEqual(full.tokens);
}, 30000);

it('真 shiki：跨行注释里追加也不串色', async () => {
  const plugin = createIncrementalHighlighter(createCodePlugin({ themes: realThemes }));
  const code = ['/* 跨行注释', '第二行', '第三行 */', 'const x = 1;'].join('\n');

  const full = await highlight(plugin, code);
  const streamed = await stream(plugin, code);
  expect(streamed.tokens).toEqual(full.tokens);
}, 30000);

it('缓存命中：同一段代码不再跑一遍高亮', () => {
  const { base, calls } = createFakeBase();
  const plugin = createIncrementalHighlighter(base);
  const first = plugin.highlight(options);
  const second = plugin.highlight(options);
  expect(calls).toHaveLength(1);
  expect(second).toBe(first);
});

it('流式追加：只重算尾部几行', () => {
  const { base, calls } = createFakeBase();
  const plugin = createIncrementalHighlighter(base);
  plugin.highlight(options);
  calls.length = 0;
  const result = plugin.highlight({ ...options, code: 'a\nb\nc\nd' });
  expect(calls).toEqual(['b\nc\nd']);
  expect(result?.tokens).toHaveLength(4);
  expect(result?.tokens[3]?.[0]?.content).toBe('d');
});

it('配色对不上：整块重算', () => {
  const { base, calls } = createFakeBase();
  const plugin = createIncrementalHighlighter(base);
  plugin.highlight({ ...options, code: 'STATE\na\nb\nc' });
  calls.length = 0;
  const result = plugin.highlight({ ...options, code: 'STATE\na\nb\nc\nd' });
  expect(calls).toEqual(['b\nc\nd', 'STATE\na\nb\nc\nd']);
  expect(result?.tokens).toHaveLength(5);
});

describe('mergeAppend 的一致性检查', () => {
  const previous = {
    code: 'line1\nline2\nline3',
    tokens: [token('line1', '#111'), token('line2', '#222'), token('line3', '#333')],
  };
  const plan = { tail: 'line2\nline3', keepLines: 1, offset: 6 };

  it('倒数第二行一致但最后一行不一致时放弃增量', () => {
    // 流式停在模板字符串中间就是这种：上下文只影响最后一行。
    // 只比第一行的话这里会被错误地拼起来，结果最后一行配色是错的。
    const tail = {
      tokens: [token('line2', '#222'), token('line3', '#999')],
    } as unknown as HighlightResult;
    expect(mergeAppend(previous, plan, tail)).toBeUndefined();
  });

  it('重叠行全都一致时才拼接，并把 offset 平移过去', () => {
    const tail = {
      tokens: [token('line2', '#222', 0), token('line3', '#333', 6)],
    } as unknown as HighlightResult;
    const merged = mergeAppend(previous, plan, tail);
    expect(merged?.tokens).toHaveLength(3);
    expect(merged?.tokens[2]?.[0]?.content).toBe('line3');
    expect(merged?.tokens[2]?.[0]?.offset).toBe(12);
  });

  it('没有可沿用的行时不做增量', () => {
    const tail = { tokens: [token('line1', '#111')] } as unknown as HighlightResult;
    expect(mergeAppend(previous, { ...plan, keepLines: 0 }, tail)).toBeUndefined();
  });
});
