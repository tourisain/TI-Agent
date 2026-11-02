// @vitest-environment jsdom
// 界面语言的取译文：英文包里有的返回英文、没有的落回中文；模块级的取值器跟着语言走。
import { afterEach, describe, expect, it } from 'vitest';
import { t, useLocaleStore } from './i18n';

const FALLBACK = 'PowerPoint 演示文稿 · 只读，应用内不直接渲染';

afterEach(() => {
  useLocaleStore.getState().setLocale('zh-CN');
});

describe('取译文', () => {
  it('语言包里有的键返回英文，没有的落回中文', () => {
    useLocaleStore.getState().setLocale('en');
    expect(t('auto.00d84618', FALLBACK)).toContain('PowerPoint');
    // 语言包里没有这个键：落回中文，界面不会缺字。
    expect(t('auto.this-key-does-not-exist', '中文兜底')).toBe('中文兜底');
  });

  it('切语言后模块级取值器跟着变（模块常量在导入时就定型，那时语言包还没加载）', () => {
    useLocaleStore.getState().setLocale('zh-CN');
    expect(t('auto.00d84618', FALLBACK)).toBe(FALLBACK);
    useLocaleStore.getState().setLocale('en');
    expect(t('auto.00d84618', FALLBACK)).toContain('PowerPoint');
  });
});
