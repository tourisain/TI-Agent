// @vitest-environment jsdom
// 崩溃页：显示错误消息，并能把 name + message + stack 复制到剪贴板供用户反馈。
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary';

let container: HTMLDivElement;
let root: Root;
const writeText = vi.fn(async (_text: string) => {});

function Boom(): never {
  throw new Error('渲染崩了');
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // React 捕获子树错误时会把错误打进 console，这里静音免得刷屏。
  vi.spyOn(console, 'error').mockImplementation(() => {});
  writeText.mockClear();
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('崩溃页显示错误消息，并能复制详情到剪贴板', async () => {
  await act(async () => {
    root.render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );
  });

  expect(container.textContent).toContain('渲染崩了');
  const copy = [...container.querySelectorAll('button')].find(
    (item) => item.textContent?.trim() === '复制详情',
  );
  expect(copy).toBeDefined();
  await act(async () => copy!.click());

  expect(writeText).toHaveBeenCalledTimes(1);
  const details = writeText.mock.calls[0]![0] as string;
  expect(details).toContain('Error');
  expect(details).toContain('渲染崩了');
});
