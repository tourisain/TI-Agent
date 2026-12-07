import { invoke, on } from './lib';
import type { KnowledgeReviewDue, ProjectMemoryApi } from '../shared/project-memory';

export type {
  KnowledgeReviewDue,
  MemorySuggestion,
  ProjectMemoryApi,
  ProjectMemorySnapshot,
} from '../shared/project-memory';

// project-memory:* 通道透传（主进程实现见 src/main/agent/project-memory.ts）。
export const projectMemory: ProjectMemoryApi = {
  read: (projectId) => invoke('project-memory:read', projectId),
  saveMemory: (projectId, content) => invoke('project-memory:save-memory', projectId, content),
  saveKnowledge: (projectId, content) =>
    invoke('project-memory:save-knowledge', projectId, content),
  verifyKnowledge: (projectId) => invoke('project-memory:verify-knowledge', projectId),
  scan: (projectId) => invoke('project-memory:scan', projectId),
  applySuggestion: (projectId, id) => invoke('project-memory:apply-suggestion', projectId, id),
  ignoreSuggestion: (projectId, id) => invoke('project-memory:ignore-suggestion', projectId, id),
  onReviewDue: (listener) => on<KnowledgeReviewDue>('project-memory:review-due', listener),
};
