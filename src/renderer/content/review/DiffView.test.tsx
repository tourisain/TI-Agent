// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DiffView } from './DiffView';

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

it('四万行差异每次最多渲染 500 行，翻页后行号连续', async () => {
  const patch = '@@ -0,0 +1,40000 @@\n' + '+x\n'.repeat(40000);
  await act(async () => root.render(<DiffView patch={patch} />));
  expect(host.querySelectorAll('[role="row"]')).toHaveLength(500);
  const next = [...host.querySelectorAll('button')].find(
    (button) => button.textContent === '下一页',
  )!;
  await act(async () => next.click());
  expect(host.querySelectorAll('[role="row"]')).toHaveLength(500);
  expect(
    host.querySelectorAll('[role="row"]')[0]!.querySelectorAll('[role="rowheader"]')[1]!
      .textContent,
  ).toBe('500');

  await act(async () => root.render(<DiffView patch={'@@ -1,1 +1,1 @@\n-old\n+new\n'} />));
  expect(host.querySelectorAll('[role="row"]')).toHaveLength(3);
  expect(host.textContent).toContain('new');
  expect(host.querySelector('button')).toBeNull();
});

it('最后一页可查看剩余行，不能继续前翻或后翻越界', async () => {
  await act(async () =>
    root.render(<DiffView patch={'@@ -0,0 +1,600 @@\n' + '+x\n'.repeat(600)} />),
  );
  const [previous, next] = host.querySelectorAll('button');
  expect(previous!.disabled).toBe(true);
  await act(async () => next!.click());
  expect(host.querySelectorAll('[role="row"]')).toHaveLength(101);
  expect(next!.disabled).toBe(true);
  await act(async () => previous!.click());
  expect(previous!.disabled).toBe(true);
});

it('默认只显示改动点，上下文折叠成一行并可展开', async () => {
  const patch = [
    '@@ -1,5 +1,5 @@',
    ' 上下文一',
    ' 上下文二',
    '-旧行',
    '+新行',
    ' 上下文三',
    ' 上下文四',
    '',
  ].join('\n');
  await act(async () => root.render(<DiffView patch={patch} />));
  // 折叠后只渲染 hunk 头与改动的两行，上下文不占位。
  expect(host.querySelectorAll('[role="row"]')).toHaveLength(3);
  const fold = [...host.querySelectorAll('button')].find((button) =>
    button.textContent?.includes('展开上下文'),
  )!;
  expect(fold).toBeTruthy();
  await act(async () => fold.click());
  expect(host.querySelectorAll('[role="row"]')).toHaveLength(7);
});

it('能在改动点之间跳转', async () => {
  const patch = [
    '@@ -1,2 +1,2 @@',
    ' 上下文',
    '-旧一',
    '+新一',
    '@@ -10,2 +10,2 @@',
    ' 上下文',
    '-旧二',
    '+新二',
    '',
  ].join('\n');
  await act(async () => root.render(<DiffView patch={patch} />));
  const next = [...host.querySelectorAll('button')].find(
    (button) => button.textContent === '下一处改动',
  )!;
  expect(host.querySelector('[role="status"]')?.textContent).toContain('第 1 / 2 处');
  await act(async () => next.click());
  expect(host.querySelector('[role="status"]')?.textContent).toContain('第 2 / 2 处');
});
