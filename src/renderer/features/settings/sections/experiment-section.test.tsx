// @vitest-environment jsdom
// 设置 › 通用 › 试验功能：上下文策略开着时给出「上下文预算」档位，
// 改档位要真的写进设置；总开关关着时子项不出现。
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ExperimentState, TiAgentApi } from '../../../../shared/api';
import { useExperimental } from '../experimental';
import { ExperimentSection } from './ExperimentSection';

let container: HTMLDivElement;
let root: Root;

const state: ExperimentState = {
  master: true,
  'usage-cost': false,
  'context-strategy': true,
  checkpoint: false,
  'git-sidebar': false,
  verifier: true,
};

const settings = {
  getExperiments: vi.fn(async () => state),
  setExperiment: vi.fn(async () => state),
  getContextCompaction: vi.fn(async () => ({ reserveTokens: 16384, keepRecentTokens: 20000 })),
  setContextCompaction: vi.fn(
    async (prefs: { reserveTokens: number; keepRecentTokens: number }) => prefs,
  ),
  getContextBudget: vi.fn(async () => 'auto'),
  setContextBudget: vi.fn(async (tier: string) => tier),
};

const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

function select(label: string): HTMLSelectElement {
  const element = document.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);
  if (!element) throw new Error(`Missing select: ${label}`);
  return element;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  window.tiAgent = { settings } as unknown as TiAgentApi;
  useExperimental.setState({ state });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete window.tiAgent;
  vi.unstubAllGlobals();
});

it('上下文策略开着时列出全部档位，改档位写进设置', async () => {
  await act(async () => root.render(<ExperimentSection />));
  await flush();
  const budget = select('上下文预算');
  expect([...budget.options].map((option) => option.value)).toEqual([
    'auto',
    '256k',
    '512k',
    '1m',
    '6m',
    '12m',
  ]);
  expect(budget.value).toBe('auto');

  await act(async () => {
    budget.value = '6m';
    budget.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush();
  expect(settings.setContextBudget).toHaveBeenCalledWith('6m');
});

it('总开关关着时子项不出现', async () => {
  useExperimental.setState({ state: { ...state, master: false } });
  await act(async () => root.render(<ExperimentSection />));
  await flush();
  expect(document.querySelector('select[aria-label="上下文预算"]')).toBeNull();
});
