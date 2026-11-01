// @vitest-environment jsdom
// 更新后重入的提示：只判断「有没有更新过」，不再解析更新内容。
import { beforeEach, expect, it } from 'vitest';
import { takePendingUpdate } from './notes';

beforeEach(() => localStorage.clear());

it('首次安装只记录版本不提示', () => {
  expect(takePendingUpdate('1.0.4')).toBe(false);
  expect(localStorage.getItem('ti-agent.release-notes.last-seen')).toBe('1.0.4');
});

it('版本变高才提示一次，同版本再次启动不提示', () => {
  localStorage.setItem('ti-agent.release-notes.last-seen', '1.0.4');
  expect(takePendingUpdate('1.2.0')).toBe(true);
  expect(localStorage.getItem('ti-agent.release-notes.last-seen')).toBe('1.2.0');
  expect(takePendingUpdate('1.2.0')).toBe(false);
});

it('跳版升级（1.0.4 → 1.10.0）也提示', () => {
  localStorage.setItem('ti-agent.release-notes.last-seen', '1.0.4');
  expect(takePendingUpdate('1.10.0')).toBe(true);
});

it('降级不提示', () => {
  localStorage.setItem('ti-agent.release-notes.last-seen', '1.2.0');
  expect(takePendingUpdate('1.0.5')).toBe(false);
});
