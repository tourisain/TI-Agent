// @vitest-environment jsdom
// 设置目录的分组标题：按分组 id 查语言包。
// 回归：早先拿「显示文字」当键去查，译文永远查不到，最后把原始 key（settings.group.basic）
// 当兜底显示在设置界面里。
import { afterEach, describe, expect, it } from 'vitest';
import { useLocaleStore } from '../../app/i18n';
import { settingsGroupLabel } from './search-index';

afterEach(() => {
  useLocaleStore.getState().setLocale('zh-CN');
});

describe('设置分组标题', () => {
  it('中文界面显示中文分组名', () => {
    useLocaleStore.getState().setLocale('zh-CN');
    expect(settingsGroupLabel('basic')).toBe('基本');
    expect(settingsGroupLabel('data')).toBe('数据');
    expect(settingsGroupLabel('model')).toBe('模型');
    expect(settingsGroupLabel('about')).toBe('关于');
  });

  it('英文界面显示英文分组名', () => {
    useLocaleStore.getState().setLocale('en');
    expect(settingsGroupLabel('basic')).toBe('Basic');
    expect(settingsGroupLabel('data')).toBe('Data');
    expect(settingsGroupLabel('model')).toBe('Model');
    expect(settingsGroupLabel('about')).toBe('About');
  });

  it('任何情况下都不吐原始 key', () => {
    for (const locale of ['zh-CN', 'en'] as const) {
      useLocaleStore.getState().setLocale(locale);
      for (const group of ['basic', 'data', 'model', 'about', 'nope']) {
        expect(settingsGroupLabel(group)).not.toContain('settings.group.');
      }
    }
  });
});
