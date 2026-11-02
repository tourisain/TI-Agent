// 本机生成的文件树：工作区里落盘的文件——笔记、导入的文档、同步下来的课件、Agent 写的产物。
// 视频单独走「视图」页，这里不重复列出。
import { useMemo } from 'react';
import { Explorer, type ExplorerItem } from '../components/ui/explorer';
import { useWorkspaceStore } from '../workspace/store';
import { t } from '../app/i18n';

/** 视频扩展名：这些文件由「视频」页承载。 */
const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi', 'ogv']);

function isVideo(name: string): boolean {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return false;
  return VIDEO_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

/** 工作区条目 → 树节点：项目为顶层容器，文件夹与文件按父子关系挂在其下。 */
function buildItems(
  entries: readonly {
    id: string;
    parentId: string | null;
    name: string;
    kind: 'folder' | 'project' | 'file' | 'source';
    updatedAt?: string;
  }[],
  query: string,
): ExplorerItem[] {
  const keyword = query.trim().toLowerCase();
  const visible = entries.filter(
    (entry) =>
      entry.kind === 'project' ||
      entry.kind === 'folder' ||
      (entry.kind === 'file' && !isVideo(entry.name)),
  );
  const items: ExplorerItem[] = visible.map((entry) => ({
    id: entry.id,
    parentId: entry.parentId,
    name: entry.name,
    container: entry.kind === 'project' || entry.kind === 'folder',
    project: entry.kind === 'project',
  }));
  if (!keyword) return items;
  // 搜索时保留命中项及其祖先链，否则命中项会因父级被过滤而看不见。
  const byId = new Map(items.map((item) => [item.id, item]));
  const matched = new Set<string>();
  for (const item of items) {
    if (!item.name.toLowerCase().includes(keyword)) continue;
    matched.add(item.id);
    let parentId = item.parentId;
    while (parentId) {
      matched.add(parentId);
      parentId = byId.get(parentId)?.parentId ?? null;
    }
  }
  return items.filter((item) => matched.has(item.id));
}

export function GeneratedFilesTree({
  expanded,
  onExpand,
  onOpen,
  onOpenToSide,
  selected,
  query,
}: {
  expanded: string[];
  onExpand: (id: string, open: boolean) => void;
  onOpen: (key: string) => void;
  /** 修饰键单击或在另一栏打开。 */
  onOpenToSide?: (key: string) => void;
  selected: string | null;
  query: string;
}) {
  const entries = useWorkspaceStore((state) => state.workspace.entries);
  const items = useMemo(() => buildItems(entries, query), [entries, query]);
  return (
    <Explorer
      expanded={expanded}
      items={items}
      label={t('auto.c8ba484e', '本机文件')}
      onExpand={onExpand}
      onOpenToSide={onOpenToSide}
      onSelect={onOpen}
      selected={selected}
    />
  );
}
