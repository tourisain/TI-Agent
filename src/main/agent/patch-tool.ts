/**
 * 补丁式编辑工具：模型给统一 diff，工具把它落到文件上。
 *
 * 与内核 edit 的差别：edit 要把改动的那一整段原文逐字发回来（空白差一个字符就失败），
 * 补丁只发改动的那几行加几行上下文 —— 改一个 500 行的文件不必重读整篇，
 * 发出去的也不是一整段原文。
 *
 * 写入走沙箱那套（路径判定 + 语法预检 + 授权闸门 + 原子写 + 审计），
 * 所以这个工具的权限与留痕与 write/edit 完全一致。
 */
import { resolve } from 'node:path';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { applyUnifiedDiff, parseUnifiedDiff } from './unified-diff';

export interface PatchToolInput {
  /** 会话目录：补丁里的路径按它解析。 */
  cwd: string;
  /** 读文件（走沙箱的路径判定）。 */
  read: (absolutePath: string) => Promise<Buffer>;
  /** 写文件（走沙箱的权限判定、语法预检、授权闸门、原子写与审计）。 */
  write: (absolutePath: string, content: string) => Promise<void>;
}

const DESCRIPTION =
  '用统一 diff（unified diff）改文件：只发改动的那几行，不必把整段原文再发一遍。' +
  '格式：`--- a/路径`、`+++ b/路径`、`@@ -起始行,行数 +起始行,行数 @@`，' +
  '下面以空格开头的行是上下文、`-` 行删除、`+` 行新增。' +
  '行号按原文件算；对不上时会报错并指出位置，先 read 那一段再按现在的内容重发。' +
  '一次改一个文件；新建文件用 write 工具。';

export function createPatchTool(input: PatchToolInput): ToolDefinition {
  return {
    name: 'apply_patch',
    label: 'apply_patch',
    description: DESCRIPTION,
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', maxLength: 1024, description: '要改的文件（相对会话目录）' },
        diff: { type: 'string', maxLength: 200_000, description: '统一 diff 格式的补丁' },
      },
      required: ['path', 'diff'],
      additionalProperties: false,
    } as unknown as ToolDefinition['parameters'],
    execute: async (_id: unknown, params: { path?: string; diff?: string }) => {
      const path = (params.path ?? '').trim();
      const diff = params.diff ?? '';
      if (!path) throw new Error('要改哪个文件？给 path。');
      const hunks = parseUnifiedDiff(diff);
      if (!hunks.length)
        throw new Error(
          '补丁里没有可用的 @@ 段：格式是 `@@ -起始行,行数 +起始行,行数 @@` 加上下文行。',
        );
      const absolutePath = resolve(input.cwd, path);
      const before = (await input.read(absolutePath)).toString('utf8');
      const result = applyUnifiedDiff(before, hunks);
      if (!result.ok) throw new Error(`补丁没贴上：${result.error}`);
      await input.write(absolutePath, result.content);
      return {
        content: [
          {
            type: 'text' as const,
            text: `已按补丁改动 ${path}（${hunks.length} 处）。`,
          },
        ],
        details: undefined,
      };
    },
  };
}
