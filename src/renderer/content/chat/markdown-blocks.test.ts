import { describe, expect, it } from 'vitest';
import { splitStableMarkdown } from './markdown-blocks';

describe('流式 Markdown 分块切分', () => {
  it('在两段之间切开：前缀冻结、尾部继续流式', () => {
    expect(splitStableMarkdown('第一段\n\n第二段还在写')).toEqual({
      stable: '第一段',
      tail: '第二段还在写',
    });
  });

  it('没有空行或空行后没有内容时不切', () => {
    expect(splitStableMarkdown('只有一段\n还在写')).toEqual({
      stable: '',
      tail: '只有一段\n还在写',
    });
    expect(splitStableMarkdown('一段\n\n')).toEqual({ stable: '', tail: '一段\n\n' });
  });

  it('围栏代码块里的空行不切，闭合后可以切', () => {
    const text = '前言\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\n后面';
    expect(splitStableMarkdown(text)).toEqual({
      stable: '前言\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```',
      tail: '后面',
    });
  });

  it('未闭合围栏后面的空行不切', () => {
    const text = '前言\n\n```\ncode\n\nmore';
    expect(splitStableMarkdown(text)).toEqual({ stable: '前言', tail: '```\ncode\n\nmore' });
  });

  it('更长的围栏不会被里面的短围栏误闭合', () => {
    const text = '````md\n```\n\n仍在代码块\n````\n\n后文';
    expect(splitStableMarkdown(text)).toEqual({
      stable: '````md\n```\n\n仍在代码块\n````',
      tail: '后文',
    });
  });

  it('$$ 数学块里的空行不切', () => {
    const text = '公式：\n\n$$\na = 1\n\nb = 2\n$$\n\n结论';
    expect(splitStableMarkdown(text)).toEqual({
      stable: '公式：\n\n$$\na = 1\n\nb = 2\n$$',
      tail: '结论',
    });
  });

  it('松散列表跨空行不切，列表结束后可以切', () => {
    expect(splitStableMarkdown('清单：\n\n1. 第一步\n\n2. 第二步')).toEqual({
      stable: '清单：',
      tail: '1. 第一步\n\n2. 第二步',
    });
    expect(splitStableMarkdown('1. 第一步\n\n2. 第二步\n\n结尾')).toEqual({
      stable: '1. 第一步\n\n2. 第二步',
      tail: '结尾',
    });
  });

  it('列表项的缩进续段跨空行不切', () => {
    const text = '前言\n\n- 第一点\n\n  续段\n\n结尾';
    expect(splitStableMarkdown(text)).toEqual({
      stable: '前言\n\n- 第一点\n\n  续段',
      tail: '结尾',
    });
  });
});
