// 工具预览的输出上限：长输出只渲染前几行，其余折成一行提示。
// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { limitOutput } from './tool-views';

it('超出的行不渲染，只记下还剩多少行', () => {
  const text = Array.from({ length: 250 }, (_, index) => `hit ${index}`).join('\n');
  const { lines, hidden } = limitOutput(text, 200);
  expect(lines).toHaveLength(200);
  expect(lines[0]).toBe('hit 0');
  expect(hidden).toBe(50);
});

it('没超上限就原样返回', () => {
  const { lines, hidden } = limitOutput('a\nb', 100);
  expect(lines).toEqual(['a', 'b']);
  expect(hidden).toBe(0);
});
