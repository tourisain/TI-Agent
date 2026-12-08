// @vitest-environment jsdom
// 远程技能库：刷新后按来源分大类、来源名跟随界面语言、候选全部列出、列表限制在一块滚动区域。
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { TiAgentApi } from '../../../../shared/api';
import { RemoteSkillsPanel } from './RemoteSkillsPanel';

let container: HTMLDivElement;
let root: Root;

function candidate(sourceId: string, sourceLabel: string, name: string) {
  return {
    id: 'repo#' + name,
    name,
    slug: name,
    repo: 'repo',
    path: 'skills/' + name + '/SKILL.md',
    sourceId,
    sourceLabel,
    exists: false,
  };
}

const scan = {
  candidates: [
    candidate('anthropic', 'Anthropic Skills', 'pdf'),
    candidate('anthropic', 'Anthropic Skills', 'docx'),
    candidate('cyber', 'Anthropic Cybersecurity', 'forensics'),
    candidate('rea', 'REA Prompts', 'triage'),
  ],
  sources: [
    { id: 'anthropic', label: 'Anthropic Skills', repo: 'a/s', found: 2, error: null },
    { id: 'cyber', label: 'Anthropic Cybersecurity', repo: 'm/c', found: 1, error: null },
    { id: 'rea', label: 'REA Prompts', repo: 'j/r', found: 1, error: null },
  ],
};

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  window.tiAgent = {
    capability: { scanSkillRegistry: async () => scan, installRegistrySkills: async () => ({}) },
  } as unknown as TiAgentApi;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it('刷新后按来源分大类、来源名本地化、候选全部列出并限制在滚动区域', async () => {
  await act(async () => root.render(<RemoteSkillsPanel onInstalled={() => {}} />));
  const refresh = [...container.querySelectorAll('button')].find((button) =>
    button.textContent?.includes('刷新'),
  )!;
  await act(async () => refresh.click());
  await act(async () => {});

  const list = container.querySelector('[data-setting-id="skills-registry-list"]')!;
  expect(list.className).toContain('overflow-y-auto');
  expect(list.className).toContain('max-h-');
  // 三个来源各一个大类标题，名字是界面语言的说法，不是上游的英文原名。
  const headings = [...list.querySelectorAll('span.text-12')].map((node) => node.textContent ?? '');
  expect(headings.some((text) => text.includes('Anthropic 官方技能'))).toBe(true);
  expect(headings.some((text) => text.includes('Anthropic 安全技能'))).toBe(true);
  // 四个候选全在：两个 anthropic + 一个 cyber + 一个 rea。
  expect(list.querySelectorAll('input[type="checkbox"]')).toHaveLength(4);
  // 不再有「超出上限」这种截断提示。
  expect(container.textContent).not.toContain('超出上限');
});
