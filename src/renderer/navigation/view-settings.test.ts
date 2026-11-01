// 设置页深链：托盘「关于」走的就是 openSettings('about')——定位到设置页的「关于」分区，
// 开发者信息在那儿。已在设置页时也要能改分区，所以请求对象每次都新建。
import { beforeEach, describe, expect, it } from 'vitest';
import { useNavigationStore } from './view';

describe('settings deep link', () => {
  beforeEach(() => useNavigationStore.setState({ view: 'home', settingsRequest: null }));

  it('opens the about section from another view', () => {
    useNavigationStore.getState().openSettings('about');
    expect(useNavigationStore.getState().view).toBe('settings');
    expect(useNavigationStore.getState().settingsRequest).toEqual({ section: 'about' });
  });

  it('re-targets the section while already in settings', () => {
    useNavigationStore.getState().openSettings('general');
    useNavigationStore.getState().openSettings('about');
    expect(useNavigationStore.getState().settingsRequest).toEqual({ section: 'about' });
  });
});
