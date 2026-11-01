import { z } from 'zod';
import { getTodoState } from '../../../todo';
import type { TodoItem } from '../../../../shared/api';
import { todoCompleted } from '../../../../shared/todo';
import { coverage, freshness, limit, match, offset, page, query, tool } from '../shared';

/** 完成语义：只有「已完成」算完成。 */
function matchesCompleted(item: TodoItem, completed: boolean | undefined) {
  return (
    completed === undefined ||
    (completed ? todoCompleted(item.status) : !todoCompleted(item.status))
  );
}

export const queryTodosTool = tool(
  '查询个人待办清单（只读本地缓存）：关键词匹配标题与备注，可按完成状态筛选。',
  z.object({ query, completed: z.boolean().optional(), offset, limit }).strict(),
  ({ query, completed, offset, limit }) => {
    const state = getTodoState();
    const items = state.items.filter(
      (item) => match(`${item.title} ${item.notes}`, query) && matchesCompleted(item, completed),
    );
    return {
      ...page(items, offset, limit),
      freshness: freshness('cached'),
      coverage: coverage('personal_todos', true),
    };
  },
);
