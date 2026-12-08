import { describe, expect, it } from 'vitest';
import {
  appendBuffer,
  clipChunk,
  clipTail,
  TERMINAL_BUFFER_MAX,
  TERMINAL_CHUNK_MAX,
} from '../limits';

describe('clipTail', () => {
  it('没超上限时原样返回同一个字符串（不额外构造）', () => {
    const text = 'abc';
    expect(clipTail(text, 10)).toBe(text);
  });

  it('超了只留尾部', () => {
    expect(clipTail('abcdef', 3)).toBe('def');
  });
});

describe('clipChunk', () => {
  it('正常输出不动', () => {
    expect(clipChunk('hello')).toBe('hello');
  });

  it('超长输出保留尾部并说明省略了多少字符，总长不超过上限', () => {
    const chunk = 'x'.repeat(1000) + 'TAIL';
    const clipped = clipChunk(chunk, 100);
    expect(clipped.length).toBeLessThanOrEqual(100);
    expect(clipped.endsWith('TAIL')).toBe(true);
    expect(clipped).toContain('输出过长');
    // 省略的字符数如实写出：1004 - 100 = 904
    expect(clipped).toContain('904');
  });

  it('上限比说明行还小时不会出现负长度', () => {
    const clipped = clipChunk('x'.repeat(500), 10);
    expect(clipped.length).toBeLessThanOrEqual(10);
  });

  it('默认上限是 256 KB', () => {
    expect(TERMINAL_CHUNK_MAX).toBe(256 * 1024);
  });
});

describe('appendBuffer', () => {
  it('累积不超过上限', () => {
    expect(appendBuffer('ab', 'cd')).toBe('abcd');
  });

  it('超过上限时丢前面、留后面', () => {
    const buffer = 'HEAD' + 'a'.repeat(59) + 'b'.repeat(60);
    const next = appendBuffer(buffer, 'TAIL', 100);
    expect(next.length).toBe(100);
    expect(next.endsWith('TAIL')).toBe(true);
    // 开头那几个字符被丢掉：留下的是尾部。
    expect(next.startsWith('HEAD')).toBe(false);
  });

  it('单块就超过上限时也不会超过缓冲上限（防瞬时峰值）', () => {
    const next = appendBuffer('', 'z'.repeat(5000), 1000);
    expect(next.length).toBeLessThanOrEqual(1000);
  });

  it('默认缓冲上限是 1 MB', () => {
    expect(TERMINAL_BUFFER_MAX).toBe(1024 * 1024);
  });
});
