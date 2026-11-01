import { z } from 'zod';
import { copyResourceToProject } from '../../../resources';
import { resourceRefSchema } from '../../../../shared/resources';
import { workspaceEntryIdSchema } from '../../../../shared/workspace';
import { tool } from '../shared';

export const copyFileToProjectTool = tool(
  '把项目文件复制为工作区文件（本地写），返回新文件路径；适合把资料沉淀进项目长期使用。只需临时读取正文时用 ti read_resource 命令，不必复制。',
  z.object({ source: resourceRefSchema, parentId: workspaceEntryIdSchema }).strict(),
  copyResourceToProject,
);
