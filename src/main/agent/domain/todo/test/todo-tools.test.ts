import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TodoItem, TodoState } from '../../../../../shared/api';
import { todoTools } from '../index';

vi.mock('../../../../todo', async () => {
  const { z } = await import('zod');
  return {
    getTodoState: vi.fn(),
    saveTodo: vi.fn(),
    removeTodo: vi.fn(),
    // 与业务 todoSaveSchema 同形（校验本身属业务层职责，这里用可放行的等价 schema）。
    todoSaveSchema: z.object({
      id: z.string().optional(),
      title: z.string(),
      notes: z.string().optional(),
      dueAt: z.string().nullable().optional(),
      completed: z.boolean().optional(),
      calendar: z.boolean().optional(),
      color: z.string().optional(),
    }),
  };
});

import { getTodoState, removeTodo, saveTodo } from '../../../../todo';

const state = vi.mocked(getTodoState);
const save = vi.mocked(saveTodo);
const remove = vi.mocked(removeTodo);

function todoItem(overrides: Partial<TodoItem>): TodoItem {
  return {
    id: '0d7d21f5-8d5a-4f97-9c7f-2f5dfc1a1b2a',
    title: '写周报',
    notes: '',
    dueAt: null,
    status: 'pending',
    readAt: null,
    createdAt: '2026-09-01T00:00:00.000Z',
    ...overrides,
  };
}

function todoState(overrides: Partial<TodoState> = {}): TodoState {
  return {
    items: [
      todoItem({
        id: '0d7d21f5-8d5a-4f97-9c7f-2f5dfc1a1b2a',
        title: '写周报',
        status: 'pending',
      }),
      todoItem({
        id: '2f0a1b3c-4d5e-6f70-8192-a3b4c5d6e7f8',
        title: '交作业',
        dueAt: '2026-10-01T16:00:00.000Z',
        status: 'completed',
      }),
    ],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.mockReturnValue(todoState());
});

describe('query_todos', () => {
  it('返回本地待办清单', () => {
    const result = todoTools.query_todos.execute({}) as {
      items: { id: string }[];
      total: number;
      freshness: unknown;
      coverage: unknown;
    };
    expect(result.total).toBe(2);
    expect(result.freshness).toEqual({ kind: 'cached' });
    expect(result.coverage).toEqual({ scope: 'personal_todos', complete: true });
  });

  it('按关键词与完成状态筛选', () => {
    const result = todoTools.query_todos.execute({ query: '作业' }) as { total: number };
    expect(result.total).toBe(1);
    const completed = todoTools.query_todos.execute({ query: '', completed: true }) as {
      total: number;
    };
    expect(completed.total).toBe(1);
    const open = todoTools.query_todos.execute({ query: '', completed: false }) as {
      total: number;
    };
    expect(open.total).toBe(1);
  });
});

describe('save_todo', () => {
  it('把颜色与完成状态透传给业务层', () => {
    save.mockReturnValue(todoState());
    const input = { title: '复习', completed: true, color: 'sage' };
    const result = todoTools.save_todo.execute(input) as { items: { title: string }[] };
    expect(save).toHaveBeenCalledWith(input);
    expect(result.items).toHaveLength(2);
  });

  it('maps a missing target id to NOT_FOUND', () => {
    save.mockImplementation(() => {
      throw new Error('待办不存在');
    });
    let caught: unknown;
    try {
      todoTools.save_todo.execute({ id: 'missing', title: 'x' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('remove_todo', () => {
  it('存在性检查通过后删除', () => {
    remove.mockReturnValue(todoState({ items: [] }));
    const result = todoTools.remove_todo.execute({
      id: '0d7d21f5-8d5a-4f97-9c7f-2f5dfc1a1b2a',
    }) as { removedId: string };
    expect(remove).toHaveBeenCalledWith('0d7d21f5-8d5a-4f97-9c7f-2f5dfc1a1b2a');
    expect(result.removedId).toBe('0d7d21f5-8d5a-4f97-9c7f-2f5dfc1a1b2a');
  });

  it('未知 id 返回 NOT_FOUND 且不落库', () => {
    let caught: unknown;
    try {
      todoTools.remove_todo.execute({ id: 'nope' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ code: 'NOT_FOUND' });
    expect(remove).not.toHaveBeenCalled();
  });
});
