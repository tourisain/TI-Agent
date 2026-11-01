// @vitest-environment jsdom
// 沙箱 iframe 文档不继承外层根字号：注入的 :root font-size 让内层正文跟随字号设置。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rootFontSize } from './root-font-size';

describe('rootFontSize', () => {
  afterEach(() => vi.restoreAllMocks());

  it('读取文档根字号；无法解析时回落到 16', () => {
    document.documentElement.style.fontSize = '12px';
    expect(rootFontSize()).toBe(12);
    // jsdom 会拒绝非法的 font-size 赋值，这里桩掉计算样式来覆盖「取不到数值」这条分支。
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      fontSize: 'not-a-size',
    } as CSSStyleDeclaration);
    expect(rootFontSize()).toBe(16);
  });
});
