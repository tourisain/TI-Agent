// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TiAgentApi, WebSearchEntryInput } from '../../../../shared/api';
import { SearchConfigDialog } from './SearchConfigDialog';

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
  delete window.tiAgent;
  vi.unstubAllGlobals();
});

function button(text: string): HTMLButtonElement {
  const found = Array.from(document.body.querySelectorAll<HTMLButtonElement>('button')).find(
    (element) => element.textContent?.trim() === text,
  );
  if (!found) throw new Error(`Missing button: ${text}`);
  return found;
}

/** 图标按钮只有 aria-label，没有文字。 */
function buttonByLabel(label: string): HTMLButtonElement {
  const found = document.body.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}

it('从模型供应商导入：密钥在主进程内部搬，界面拿不到真值', async () => {
  const importWebSearchKey = vi.fn(async () => [
    {
      id: 'e-1',
      name: 'DeepSeek（学校账号）',
      provider: 'deepseek' as const,
      hasKey: true,
      useForFetch: false,
    },
  ]);
  const saveWebSearchEntry = vi.fn(async (_entry: WebSearchEntryInput) => []);
  window.tiAgent = {
    capability: {
      listWebSearchEntries: async () => [],
      listWebSearchKeySources: async () => [{ id: 'deepseek-model', name: '学校账号' }],
      importWebSearchKey,
      saveWebSearchEntry,
    },
  } as unknown as TiAgentApi;

  await act(async () => root.render(<SearchConfigDialog onClose={() => {}} />));
  await act(async () => button('从模型供应商导入').click());

  expect(importWebSearchKey).toHaveBeenCalledExactlyOnceWith('deepseek-model');
  // 界面上只有脱敏条目：密钥既没进输入框，也没进 DOM。
  expect(document.body.textContent).toContain('DeepSeek（学校账号）');
  expect(document.body.textContent).not.toContain('sk-');
  expect(document.querySelector<HTMLInputElement>('input[type="password"]')).toBeNull();
});

it('编辑已有条目：密钥框留空表示沿用已存的那一份', async () => {
  const saveWebSearchEntry = vi.fn(async (_entry: WebSearchEntryInput) => []);
  window.tiAgent = {
    capability: {
      listWebSearchEntries: async () => [
        { id: 'e-1', name: '学校搜索', provider: 'brave' as const, hasKey: true },
      ],
      listWebSearchKeySources: async () => [],
      importWebSearchKey: async () => null,
      saveWebSearchEntry,
    },
  } as unknown as TiAgentApi;

  await act(async () => root.render(<SearchConfigDialog onClose={() => {}} />));
  await act(async () => buttonByLabel('编辑 学校搜索').click());

  const key = document.querySelector<HTMLInputElement>('input[type="password"]')!;
  expect(key.value).toBe('');
  expect(key.placeholder).toContain('留空则不修改');
  await act(async () => document.querySelector<HTMLFormElement>('form')!.requestSubmit());

  expect(saveWebSearchEntry).toHaveBeenCalledExactlyOnceWith({
    name: '学校搜索',
    id: 'e-1',
    provider: 'brave',
    apiKey: '',
  });
});
