// @vitest-environment jsdom
// 设置 › 通用 › 本机资源：内存与磁盘的数字，量不出来时不显示旧数。
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TiAgentApi } from '../../../../shared/api';
import { ResourceUsage } from './ResourceUsage';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete window.tiAgent;
  vi.unstubAllGlobals();
});

function button(text: string): HTMLButtonElement {
  const element = [...container.querySelectorAll('button')].find(
    (item) => item.textContent?.trim() === text,
  );
  if (!element) throw new Error(`Missing button: ${text}`);
  return element;
}

const usage = {
  memoryBytes: 320 * 1024 * 1024,
  processCount: 4,
  disk: {
    appDataBytes: 50 * 1024 * 1024,
    workspaceBytes: 12 * 1024 * 1024,
    sessionsBytes: 8 * 1024 * 1024,
  },
};

it('显示内存与磁盘占用，点「重新统计」会重新量一次', async () => {
  const local = vi.fn(async () => usage);
  window.tiAgent = { usage: { local } } as unknown as TiAgentApi;

  await act(async () => root.render(<ResourceUsage />));
  expect(container.textContent).toContain('320 MB');
  expect(container.textContent).toContain('50 MB');
  expect(container.textContent).toContain('12 MB');
  expect(container.textContent).toContain('8 MB');
  expect(container.textContent).toContain('4 个进程');
  expect(local).toHaveBeenCalledTimes(1);

  await act(async () => button('重新统计').click());
  expect(local).toHaveBeenCalledTimes(2);
});

it('统计失败时不显示旧数字', async () => {
  window.tiAgent = {
    usage: {
      local: async () => {
        throw new Error('量不到');
      },
    },
  } as unknown as TiAgentApi;

  await act(async () => root.render(<ResourceUsage />));
  expect(container.textContent).toContain('正在计算');
  expect(container.textContent).not.toMatch(/\d+\s?(MB|GB|KB)/);
});
