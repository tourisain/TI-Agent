// @vitest-environment jsdom
// 思考中的等待指示：三点错峰呼吸；系统要求减少动态效果时静止。
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ThinkingDots } from './ThinkingDots';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it('渲染三个错峰的呼吸点，且对读屏隐藏', async () => {
  await act(async () => root.render(<ThinkingDots />));
  const dots = host.querySelectorAll('span[aria-hidden] > span');
  expect(dots).toHaveLength(3);
  const delays = [...dots].map((dot) => (dot as HTMLElement).style.animationDelay);
  expect(new Set(delays).size).toBe(3);
  expect(host.querySelector('span[aria-hidden]')?.getAttribute('aria-hidden')).toBe('true');
});
