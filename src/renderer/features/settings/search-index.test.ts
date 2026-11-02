// 设置搜索索引：全局搜索 setting 目标与关键词路由（设置页内搜索已随全局搜索统一移除）。
import { afterEach, describe, expect, it } from 'vitest';
import { useLocaleStore } from '../../app/i18n';
import { settingsResultsFor } from './search-index';

afterEach(() => {
  useLocaleStore.getState().setLocale('zh-CN');
});

describe('settingsResultsFor (global search)', () => {
  it('targets the current section set and matches keywords', () => {
    const results = settingsResultsFor('导航');
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      kind: 'setting',
      id: 'general',
      target: { page: 'settings', section: 'general' },
    });
  });

  it('英文界面显示英文的分类名与摘要（不是中文原文）', () => {
    useLocaleStore.getState().setLocale('en');
    const results = settingsResultsFor('导航');
    expect(results[0]?.title).toBe('General');
    expect(results[0]?.subtitle).toBe('Settings · Launch at login and system notifications');
  });
});
