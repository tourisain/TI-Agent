// 会话行为统计：工具调用、检索命中与三种缺页。
//
// 计数一直记（只在内存里）：开着的时候数字才是真的。
import { beforeEach, describe, expect, it } from 'vitest';

import { behaviorOf, clearBehavior, countGap, countSearch, countTool } from '../session-stats';

beforeEach(() => {
  clearBehavior('s1');
});

describe('会话行为统计', () => {
  it('工具调用与检索各自计数', () => {
    countTool('s1');
    countTool('s1');
    countSearch('s1', 3);
    countSearch('s1', 0);
    expect(behaviorOf('s1')).toEqual({ tools: 2, searches: 2, hits: 1, gaps: 1 });
  });

  it('检索没命中算一次缺页；路径解析不到与读不到文件也算', () => {
    countSearch('s1', 0);
    countGap('s1');
    countGap('s1');
    expect(behaviorOf('s1').gaps).toBe(3);
  });

  it('不同会话各算各的', () => {
    countTool('s1');
    countTool('s2');
    expect(behaviorOf('s1').tools).toBe(1);
    expect(behaviorOf('s2').tools).toBe(1);
    clearBehavior('s2');
    expect(behaviorOf('s2').tools).toBe(0);
  });

  it('没有会话 id 的调用不记（远端会话没有本机计数）', () => {
    countTool(null);
    countSearch(null, 0);
    countGap(null);
    expect(behaviorOf('s1')).toEqual({ tools: 0, searches: 0, hits: 0, gaps: 0 });
  });

  it('计数不挂在试验开关上：开着的时候数字才是真的', () => {
    countTool('s1');
    countSearch('s1', 3);
    countSearch('s1', 0);
    countGap('s1');
    expect(behaviorOf('s1')).toEqual({ tools: 1, searches: 2, hits: 1, gaps: 2 });
  });
});
