// 项目记忆的跨进程契约：主进程读写记忆文件，渲染层读改。
/** 扫描项目会话得到的建议。 */
export interface MemorySuggestion {
  id: string;
  kind: 'command' | 'error' | 'question' | 'keyword' | 'todo';
  text: string;
  count: number;
  status: 'pending' | 'applied' | 'ignored';
}

/** 项目知识该复核了：主进程推给界面的提醒。 */
export interface KnowledgeReviewDue {
  projectId: string;
  verifiedAt: string | null;
}

export interface ProjectMemorySnapshot {
  projectId: string;
  /** 记忆正文。 */
  memory: string;
  lessons: string[];
  knowledge: {
    content: string;
    verifiedAt: string | null;
    needsReview: boolean;
  };
  suggestions: MemorySuggestion[];
  /** 四个文件的真实路径。 */
  paths: { memory: string; lessons: string; knowledge: string; suggestions: string };
}

export interface ProjectMemoryApi {
  read(projectId: string): Promise<ProjectMemorySnapshot>;
  saveMemory(projectId: string, content: string): Promise<ProjectMemorySnapshot>;
  saveKnowledge(projectId: string, content: string): Promise<ProjectMemorySnapshot>;
  verifyKnowledge(projectId: string): Promise<ProjectMemorySnapshot>;
  scan(projectId: string): Promise<ProjectMemorySnapshot>;
  applySuggestion(projectId: string, id: string): Promise<ProjectMemorySnapshot>;
  ignoreSuggestion(projectId: string, id: string): Promise<ProjectMemorySnapshot>;
  onReviewDue(listener: (due: KnowledgeReviewDue) => void): () => void;
}
