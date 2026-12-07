// 项目记忆标签页：标签 id 里带着项目 id，面板据此取那个项目的记忆。
import { ProjectMemoryPanel } from './ProjectMemoryPanel';

export function ProjectMemoryTab({ tabId }: { tabId: string }) {
  const projectId = tabId.slice(tabId.indexOf(':') + 1);
  return <ProjectMemoryPanel projectId={projectId} />;
}
