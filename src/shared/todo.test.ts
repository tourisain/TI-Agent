import { describe, expect, it } from 'vitest';
import { todoCompleted, todoStatusLabels } from './todo';

describe('个人待办的完成语义', () => {
  it('只有「已完成」算完成', () => {
    expect(todoCompleted('completed')).toBe(true);
    expect(todoCompleted('pending')).toBe(false);
  });

  it('两种状态各有一个标签', () => {
    expect(todoStatusLabels).toEqual({ pending: '未完成', completed: '已完成' });
  });
});
