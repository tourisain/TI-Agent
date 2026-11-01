// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TiAgentApi } from '../../../../shared/api';
import { SandboxSection } from './SandboxSection';
import { useToastStore } from '../../../app/toasts';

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
  for (const toast of useToastStore.getState().toasts) useToastStore.getState().dismiss(toast.id);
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

it('切换权限档位并回写主进程', async () => {
  const setSandboxTier = vi.fn(async (tier: string) => tier);
  window.tiAgent = {
    settings: {
      getSandboxTier: async () => 'workspace',
      setSandboxTier,
      getAuditKeepAll: async () => false,
      listAudit: async () => [],
      getKernelSandbox: async () => ({
        platform: 'Windows',
        available: true,
        backend: 'job-object',
      }),
      getKernelTier: async () => 'low-integrity',
    },
  } as unknown as TiAgentApi;
  await act(async () => root.render(<SandboxSection />));
  expect(container.querySelector('[aria-pressed="true"]')?.textContent).toBe('工作区');
  await act(async () => button('只读').click());
  expect(setSandboxTier).toHaveBeenCalledWith('read-only');
});

it('列出审计记录，被拦下的标出来，只有带原文的能回滚', async () => {
  const rollbackAudit = vi.fn(async () => ({ ok: true, message: '已回滚' }));
  window.tiAgent = {
    settings: {
      getSandboxTier: async () => 'workspace',
      setSandboxTier: async (tier: string) => tier,
      getAuditKeepAll: async () => false,
      listAudit: async () => [
        {
          id: 'a-1',
          time: '2026-01-02T03:04:05.000Z',
          sessionId: null,
          tool: 'bash',
          target: 'rm -rf /',
          allowed: false,
          reason: '递归删除根目录或家目录',
        },
        {
          id: 'b-2',
          time: '2026-01-02T03:05:05.000Z',
          sessionId: null,
          tool: 'write',
          target: 'C:/proj/a.txt',
          path: 'C:/proj/a.txt',
          allowed: true,
          before: 'old',
          afterHash: 'hash',
        },
      ],
      rollbackAudit,
      getKernelSandbox: async () => ({
        platform: 'Windows',
        available: true,
        backend: 'job-object',
      }),
      getKernelTier: async () => 'low-integrity',
    },
  } as unknown as TiAgentApi;
  await act(async () => root.render(<SandboxSection />));
  expect(container.textContent).toContain('已拦下');
  expect(container.textContent).toContain('已放行');
  const rollbackButtons = [...container.querySelectorAll('button')].filter(
    (item) => item.textContent?.trim() === '回滚',
  );
  expect(rollbackButtons).toHaveLength(1);
  await act(async () => rollbackButtons[0]!.click());
  expect(rollbackAudit).toHaveBeenCalledWith('b-2');
});
