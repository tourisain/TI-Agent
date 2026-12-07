// Vault 笔记树：扁平的 .md 清单拼成目录树，目录可展开折叠。
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FileText, Folder, FolderOpen } from 'lucide-react';
import type { VaultNote } from '../../../shared/layout';
import { cn } from '../../lib/utils';
import { t } from '../../app/i18n';

interface TreeFolder {
  kind: 'folder';
  name: string;
  path: string;
  children: TreeEntry[];
}

interface TreeFile {
  kind: 'file';
  name: string;
  path: string;
}

type TreeEntry = TreeFolder | TreeFile;

/** 目录在前、文件在后，各自按名字排序。 */
function sortEntries(entries: TreeEntry[]): void {
  entries.sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === 'folder' ? -1 : 1;
    return left.name.localeCompare(right.name);
  });
  for (const entry of entries) if (entry.kind === 'folder') sortEntries(entry.children);
}

/** 扁平清单 → 目录树。 */
function buildTree(notes: VaultNote[]): TreeFolder {
  const root: TreeFolder = { kind: 'folder', name: '', path: '', children: [] };
  for (const note of notes) {
    const parts = note.path.split('/');
    const name = parts.pop() ?? note.path;
    let folder = root;
    let prefix = '';
    for (const part of parts) {
      prefix = prefix ? `${prefix}/${part}` : part;
      let next = folder.children.find(
        (child): child is TreeFolder => child.kind === 'folder' && child.name === part,
      );
      if (!next) {
        next = { kind: 'folder', name: part, path: prefix, children: [] };
        folder.children.push(next);
      }
      folder = next;
    }
    folder.children.push({ kind: 'file', name, path: note.path });
  }
  sortEntries(root.children);
  return root;
}

/** 选中笔记所在目录的路径前缀（用来默认展开）。 */
function folderPathOf(notePath: string): string[] {
  const parts = notePath.split('/');
  parts.pop();
  const prefixes: string[] = [];
  let prefix = '';
  for (const part of parts) {
    prefix = prefix ? `${prefix}/${part}` : part;
    prefixes.push(prefix);
  }
  return prefixes;
}

function TreeEntryView({
  entry,
  depth,
  expanded,
  selected,
  onSelect,
  onToggle,
}: {
  entry: TreeEntry;
  depth: number;
  expanded: Set<string>;
  selected: string | null;
  onSelect: (path: string) => void;
  onToggle: (path: string) => void;
}) {
  const indent = { paddingLeft: `${depth * 12 + 8}px` };
  if (entry.kind === 'file')
    return (
      <button
        type="button"
        onClick={() => onSelect(entry.path)}
        style={indent}
        title={entry.path}
        className={cn(
          'flex w-full items-center gap-1.5 py-1 pr-2 text-left text-13 text-ink-2 hover:bg-hover',
          selected === entry.path && 'bg-hover text-ink',
        )}
      >
        <FileText className="size-3.5 shrink-0 text-ink-3" />
        <span className="truncate">{entry.name.replace(/\.md$/i, '')}</span>
      </button>
    );
  const open = expanded.has(entry.path);
  return (
    <div>
      <button
        type="button"
        onClick={() => onToggle(entry.path)}
        style={indent}
        className="flex w-full items-center gap-1 py-1 pr-2 text-left text-13 text-ink-2 hover:bg-hover"
      >
        {open ? (
          <ChevronDown className="size-3.5 shrink-0 text-ink-3" />
        ) : (
          <ChevronRight className="size-3.5 shrink-0 text-ink-3" />
        )}
        {open ? (
          <FolderOpen className="size-3.5 shrink-0 text-ink-3" />
        ) : (
          <Folder className="size-3.5 shrink-0 text-ink-3" />
        )}
        <span className="truncate">{entry.name}</span>
      </button>
      {open &&
        entry.children.map((child) => (
          <TreeEntryView
            key={child.path}
            entry={child}
            depth={depth + 1}
            expanded={expanded}
            selected={selected}
            onSelect={onSelect}
            onToggle={onToggle}
          />
        ))}
    </div>
  );
}

/** Vault 笔记树：左边一栏，点笔记即在右侧打开。 */
export function VaultTree({
  notes,
  selected,
  truncated,
  onSelect,
}: {
  notes: VaultNote[];
  selected: string | null;
  truncated: boolean;
  onSelect: (path: string) => void;
}) {
  const tree = useMemo(() => buildTree(notes), [notes]);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  // 选中的笔记在哪个目录，就把那条链上的目录都展开。
  useEffect(() => {
    if (!selected) return;
    const prefixes = folderPathOf(selected);
    if (!prefixes.length) return;
    setExpanded((current) => {
      const next = new Set(current);
      for (const prefix of prefixes) next.add(prefix);
      return next;
    });
  }, [selected]);
  const toggle = (path: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  return (
    <div className="flex w-64 shrink-0 flex-col overflow-hidden border-r border-line">
      <div className="min-h-0 flex-1 overflow-auto py-1">
        {tree.children.length === 0 ? (
          <p className="px-3 py-2 text-xs text-ink-3">
            {t('vault.emptyTree', '这个 Vault 里还没有 Markdown 笔记')}
          </p>
        ) : (
          tree.children.map((child) => (
            <TreeEntryView
              key={child.path}
              entry={child}
              depth={0}
              expanded={expanded}
              selected={selected}
              onSelect={onSelect}
              onToggle={toggle}
            />
          ))
        )}
      </div>
      {truncated && (
        <p className="shrink-0 border-t border-line px-3 py-1.5 text-xs text-ink-3">
          {t('vault.truncated', '笔记太多，这里只列出一部分')}
        </p>
      )}
    </div>
  );
}
