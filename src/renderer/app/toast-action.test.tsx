// @vitest-environment jsdom
// toast 的可选动作（如「重试」）：按钮渲染在卡片右侧，点一下这条通知就没了，动作照常执行。
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { showToast, ToastHost, useToastStore } from './toasts';

let container: HTMLDivElement;
let root: Root;

function button(text: string): HTMLButtonElement {
  const element = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.textContent?.trim() === text,
  );
  if (!element) throw new Error(`Missing button: ${text}`);
  return element;
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  useToastStore.setState({ toasts: [] });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<ToastHost />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('渲染动作按钮，点击后关掉这条通知并执行动作', async () => {
  const onClick = vi.fn();
  await act(async () => {
    showToast({
      variant: 'error',
      title: '打开失败',
      description: '磁盘忙',
      action: { label: '重试', onClick },
    });
  });
  await act(async () => button('重试').click());
  expect(onClick).toHaveBeenCalledTimes(1);
  expect(useToastStore.getState().toasts).toHaveLength(0);
});

it('没有动作时不渲染按钮', async () => {
  await act(async () => {
    showToast({ variant: 'error', title: '打开失败', description: '磁盘忙' });
  });
  expect(container.querySelectorAll('button')).toHaveLength(1);
});
