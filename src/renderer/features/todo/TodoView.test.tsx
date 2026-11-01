// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TodoItem, TodoState } from '../../../shared/api';
import { TodoView } from './TodoView';

const dueAt = new Date(2026, 9, 21, 23, 59).toISOString();
const items: TodoItem[] = [
  {
    id: 'todo:1',
    title: '课程作业',
    notes: '',
    dueAt,
    status: 'pending',
    readAt: null,
    createdAt: dueAt,
  },
  {
    id: 'todo:2',
    title: '无截止日期待办',
    notes: '',
    dueAt: null,
    status: 'pending',
    readAt: null,
    createdAt: dueAt,
  },
];
const state: TodoState = { items };

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  window.tiAgent = {
    todo: {
      getState: vi.fn(async () => state),
      onUpdate: vi.fn(() => () => {}),
      markRead: vi.fn(async () => state),
      save: vi.fn(async () => state),
      remove: vi.fn(async () => state),
    },
  } as unknown as NonNullable<typeof window.tiAgent>;
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete window.tiAgent;
  vi.restoreAllMocks();
});

describe('TODO 视图', () => {
  it('默认显示月历，可切换列表查看', async () => {
    await act(async () => {
      root.render(<TodoView />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(host.querySelector('[aria-label="待办日历"]')).not.toBeNull();
    const findButton = (label: string) =>
      [...host.querySelectorAll('button')].find((button) => button.textContent?.includes(label));
    const listButton = findButton('列表')!;
    expect(listButton).toBeDefined();

    await act(async () => {
      listButton.click();
    });

    expect(host.querySelector('[aria-label="待办日历"]')).toBeNull();
    expect(host.textContent).toContain('课程作业');
    expect(host.textContent).toContain('无截止日期待办');
  });
});
