import { z } from 'zod';
import { workspaceEntryIdSchema } from './workspace';

// Workspace references accept real file paths and registered entry UUIDs; other resources retain domain IDs.
export const resourceRefSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('workspace'), id: workspaceEntryIdSchema }).strict(),
]);

export type ResourceRef = z.infer<typeof resourceRefSchema>;
