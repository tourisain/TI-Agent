import { z } from 'zod';
import { getWorkspaceState } from '../../../workspace/api';
import { workspaceEntryIdSchema } from '../../../../shared/workspace';
import { limit, match, offset, page, query, tool } from '../shared';

export const listWorkspaceEntriesTool = tool(
  '浏览或按名称弱过滤工作区条目（项目、文件夹、笔记、本地文件）。只读。query 为空即浏览；parentId 限定直接子条目，缺省列全部。返回条目与可经 ti read_resource 命令读取的引用。',
  z
    .object({ query, parentId: workspaceEntryIdSchema.nullable().optional(), offset, limit })
    .strict(),
  async ({ query, parentId, offset, limit }) => {
    const state = getWorkspaceState();
    const result = page(
      state.entries
        .filter(
          (item) =>
            (parentId === undefined || item.parentId === parentId) && match(item.name, query),
        )
        .map((item) => ({ ...item, ref: { type: 'workspace', id: item.id } })),
      offset,
      limit,
    );
    // 截断要说出来：模型不能把不完整的列表当成全部。
    if (state.truncated)
      return {
        ...result,
        warnings: ['工作区太大，遍历被深度或条目上限截断，这里不是全部条目。'],
      };
    return result;
  },
);
