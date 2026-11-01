// @vitest-environment jsdom
// diff 视图折叠未改动的连续行：一次改动往往只碰几行，整份文件铺开既慢又看不出改在哪。
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CodeBlock, { type DiffRow } from './CodeBlock';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function contextRows(count: number, start: number): DiffRow[] {
  return Array.from({ length: count }, (_, index) => ({
    old: start + index,
    cur: start + index,
    type: 'ctx' as const,
    pieces: [{ text: `上下文 ${start + index}` }],
  }));
}

it('未改动的连续行折叠成一行，点开才全部展开', async () => {
  const diff: DiffRow[] = [
    ...contextRows(8, 1),
    { old: 9, cur: 9, type: 'add', pieces: [{ text: '新增行' }] },
  ];
  await act(async () => root.render(<CodeBlock diff={diff} variant="Diff" />));
  // 改动点前后各留 3 行上下文，中间折成一行。
  expect(host.querySelectorAll('code')).toHaveLength(7);
  const fold = [...host.querySelectorAll('button')].find((button) =>
    button.textContent?.includes('未改动'),
  )!;
  expect(fold).toBeTruthy();
  await act(async () => fold.click());
  expect(host.querySelectorAll('code')).toHaveLength(9);
});

it('改动不多的文件不折叠', async () => {
  const diff: DiffRow[] = [
    { old: 1, cur: 1, type: 'ctx', pieces: [{ text: '上下文' }] },
    { old: 2, cur: 2, type: 'del', pieces: [{ text: '旧行' }] },
    { old: null, cur: 2, type: 'add', pieces: [{ text: '新行' }] },
  ];
  await act(async () => root.render(<CodeBlock diff={diff} variant="Diff" />));
  expect(host.querySelectorAll('code')).toHaveLength(3);
  expect([...host.querySelectorAll('button')].some((b) => b.textContent?.includes('未改动'))).toBe(
    false,
  );
});
