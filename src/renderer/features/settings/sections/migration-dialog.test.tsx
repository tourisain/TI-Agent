// @vitest-environment jsdom
// 设置 › 内置能力 › 从其它 Agent 迁移：只读扫描出的清单按来源列出，勾选来源与类别后执行。
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MigrationSourceView, TiAgentApi } from '../../../../shared/api';
import { MigrationDialog } from './MigrationDialog';

let container: HTMLDivElement;
let root: Root;

const sources: MigrationSourceView[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    assets: {
      instruction: [{ id: 'CLAUDE.md', label: 'CLAUDE.md', path: '/h/.claude/CLAUDE.md' }],
      skills: [{ id: 'x', label: 'x', path: '/h/.claude/skills/x' }],
      mcp: [{ id: 'fs', label: 'fs' }],
      sessions: [{ id: 's1', label: 'proj', path: '/h/.claude/projects/proj/s1.jsonl' }],
    },
  },
  {
    id: 'aider',
    label: 'Aider',
    assets: { instruction: [], skills: [], mcp: [], sessions: [] },
    note: '未检测到可迁移的内容',
  },
];

function api(overrides: Partial<TiAgentApi['capability']> = {}) {
  const capability = {
    scanMigrationSources: vi.fn(async () => sources),
    runMigration: vi.fn(async () => [
      {
        sourceId: 'claude-code',
        sourceLabel: 'Claude Code',
        category: 'skills' as const,
        imported: 1,
        skipped: 0,
        warnings: [],
      },
    ]),
    ...overrides,
  } as unknown as TiAgentApi['capability'];
  window.tiAgent = { capability } as unknown as TiAgentApi;
  return capability;
}

const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
function button(text: string): HTMLButtonElement {
  const element = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.textContent?.trim() === text,
  );
  if (!element) throw new Error(`Missing button: ${text}`);
  return element;
}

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

it('扫描结果按来源列出各类数量，没有内容的来源勾不了', async () => {
  api();
  await act(async () => root.render(<MigrationDialog onClose={() => {}} />));
  await flush();
  const text = document.body.textContent ?? '';
  expect(text).toContain('Claude Code');
  expect(text).toContain('全局指令 1 · 技能 1 · MCP 服务器 1 · 会话历史 1');
  expect(text).toContain('未检测到可迁移的内容');
  const boxes = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  // 四个类别 + 两个来源；Aider 没有内容，勾选框禁用。
  expect(boxes).toHaveLength(6);
  expect(boxes[5]!.disabled).toBe(true);
});

it('勾选来源与类别后执行迁移，并显示导入结果', async () => {
  const capability = api();
  await act(async () => root.render(<MigrationDialog onClose={() => {}} />));
  await flush();
  const boxes = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  await act(async () => boxes[4]!.click());
  await act(async () => button('开始迁移').click());
  await flush();
  expect(capability.runMigration).toHaveBeenCalledWith({
    sources: ['claude-code'],
    categories: ['instruction', 'skills', 'mcp', 'sessions'],
  });
  expect(document.body.textContent).toContain('Claude Code · 技能');
  expect(document.body.textContent).toContain('导入 1，跳过 0');
});

it('取消一个类别后只迁其余类别', async () => {
  const capability = api();
  await act(async () => root.render(<MigrationDialog onClose={() => {}} />));
  await flush();
  const boxes = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  await act(async () => boxes[0]!.click());
  await act(async () => boxes[4]!.click());
  await act(async () => button('开始迁移').click());
  await flush();
  expect(capability.runMigration).toHaveBeenCalledWith({
    sources: ['claude-code'],
    categories: ['skills', 'mcp', 'sessions'],
  });
});
