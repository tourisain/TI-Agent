// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CompactionProgress } from './CompactionProgress';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it('压缩进度在对话里显示一行，字号与正文一致', () => {
  act(() => root.render(<CompactionProgress view={{ kind: 'compacting' }} />));
  const line = host.querySelector('p');
  expect(line?.textContent).toContain('正在压缩上下文');
  // 正文是 text-13：进度行跟着正文走，不做成小字灰条，也不做成横幅。
  expect(line?.className).toContain('text-13');
  expect(line?.getAttribute('role')).toBe('status');
});

it('转存的份数与重建的次数都进文案', () => {
  act(() => root.render(<CompactionProgress view={{ kind: 'spilled', count: 12 }} />));
  expect(host.querySelector('p')?.textContent).toContain('12');
  act(() => root.render(<CompactionProgress view={{ kind: 'rebuilding', attempt: 2, max: 2 }} />));
  expect(host.querySelector('p')?.textContent).toContain('2/2');
});
