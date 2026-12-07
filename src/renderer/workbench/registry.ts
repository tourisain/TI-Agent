// 内容类型注册表：TabKind → { 组件, 图标, 标题解析 }；workbench 引用 content/ 的唯一入口。
// 标题解析同步读取 workspace/sessions 镜像；镜像变化的即时刷新由装配层（WorkbenchShell）订阅镜像完成。
import { lazy, type ComponentType } from 'react';
import { create } from 'zustand';
import {
  BookOpen,
  Brain,
  Eye,
  FileText,
  GitCompare,
  MessageSquare,
  SquareTerminal,
} from 'lucide-react';
import type { TabId, TabKind, VaultApi } from '../../shared/layout';
import { useSessions } from '../sessions/store';
import { titleOf as entryTitleOf } from '../workspace/entry-dialogs';
import { reviewTabTitle } from '../content/review/tab-id';
import { useWorkbenchLayout } from './layout-store';
import { t } from '../app/i18n';

// 内容域懒加载：组件首次渲染时才求值对应模块（TabGroup 渲染处有 Suspense 骨架兜底）。
const ChatTab: ComponentType<TabComponentProps> = lazy(() =>
  import('../content/chat').then((m) => ({ default: m.ChatTab })),
);
const NoteTab: ComponentType<TabComponentProps> = lazy(() =>
  import('../content/note').then((m) => ({ default: m.NoteTab })),
);
const PreviewTab: ComponentType<TabComponentProps> = lazy(() =>
  import('../content/preview').then((m) => ({ default: m.PreviewTab })),
);
const ReviewTab: ComponentType<TabComponentProps> = lazy(() =>
  import('../content/review').then((m) => ({ default: m.ReviewTab })),
);
const TerminalTab: ComponentType<TabComponentProps> = lazy(() =>
  import('../content/terminal/TerminalTab').then((m) => ({ default: m.TerminalTab })),
);
const ObsidianTab: ComponentType<TabComponentProps> = lazy(() =>
  import('../content/obsidian/ObsidianTab').then((m) => ({ default: m.ObsidianTab })),
);
const ProjectMemoryTab: ComponentType<TabComponentProps> = lazy(() =>
  import('../features/project-memory/ProjectMemoryTab').then((m) => ({
    default: m.ProjectMemoryTab,
  })),
);

/** 内容组件契约：tabId 定位数据，groupId 用于按组隔离的编辑器会话键（TabId+groupId）。 */
export interface TabComponentProps {
  tabId: TabId;
  groupId: string;
}

export interface TabDescriptor {
  component: ComponentType<TabComponentProps>;
  icon: ComponentType<{ className?: string }>;
  /** 标题解析：条目/资料键查 workspace 镜像，会话键查 sessions 镜像的摘要标题。 */
  title: (tabId: TabId) => string;
}

/** 会话标题：在各池摘要列表里找；列表未载入时给中性的「对话」。 */
function chatTitleOf(sessionId: string): string {
  for (const list of Object.values(useSessions.getState().lists)) {
    const hit = list.find((session) => session.id === sessionId);
    if (hit) return hit.title || t('auto.ea4b29f5', '新对话');
  }
  const chat = useSessions.getState().chats[sessionId];
  return chat && chat.messages.length === 0
    ? t('auto.ea4b29f5', '新对话')
    : t('auto.6bf6d3f3', '对话');
}

const payloadOf = (tabId: TabId) => tabId.slice(tabId.indexOf(':') + 1);

/** Obsidian 标签的键：标签页固定，笔记选择放在状态里。 */
export const VAULT_TAB_ID = 'obsidian:vault' as TabId;

/** 当前选中的笔记：界面与 Agent 共用同一份。 */
export const useVaultSelection = create<{
  path: string | null;
  setPath: (path: string | null) => void;
}>((set) => ({ path: null, setPath: (path) => set({ path }) }));

/**
 * 渲染层的 Vault 能力。
 *
 * preload 里挂的是 window.tiAgent.vault —— 父进程接线前这里拿到 null，
 * 界面据此提示「尚未接入」，而不是崩在 undefined 上。
 */
export function vaultApi(): VaultApi | null {
  return window.tiAgent?.vault ?? null;
}

/**
 * 打开一篇笔记：选中它，并把 Obsidian 标签页叫出来。
 *
 * 标签页是固定的（VAULT_TAB_ID），换笔记换的是选中的那篇 —— 标签不搬家，
 * 标题也不随笔记跳。Agent 与界面共用同一份选择。
 */
export function openVaultNote(path: string, groupId?: string): void {
  useVaultSelection.getState().setPath(path);
  useWorkbenchLayout.getState().openTab(VAULT_TAB_ID, groupId);
}

// Agent 在对话里打开某篇笔记时，工作台把 Obsidian 标签页叫出来并显示它。
// 订阅挂在注册表上：首页与工作台都会加载它，组件不必各自订阅一份。
vaultApi()?.onOpenNote((path) => openVaultNote(path));

export const registry: Record<TabKind, TabDescriptor> = {
  chat: {
    component: ChatTab,
    icon: MessageSquare,
    title: (tabId) => chatTitleOf(payloadOf(tabId)),
  },
  note: {
    component: NoteTab,
    icon: FileText,
    title: (tabId) => entryTitleOf(payloadOf(tabId)),
  },
  preview: {
    component: PreviewTab,
    icon: Eye,
    // preview:source:{id} 的载荷即 source:{id} 文档键，entryTitleOf 直接可用。
    title: (tabId) => entryTitleOf(payloadOf(tabId)),
  },
  review: { component: ReviewTab, icon: GitCompare, title: reviewTabTitle },
  terminal: { component: TerminalTab, icon: SquareTerminal, title: () => 'Terminal' },
  obsidian: { component: ObsidianTab, icon: BookOpen, title: () => t('vault.tab', 'Obsidian') },
  memory: {
    component: ProjectMemoryTab,
    icon: Brain,
    title: () => t('projectMemory.title', '项目记忆'),
  },
};

export function kindOf(tabId: TabId): TabKind {
  return tabId.slice(0, tabId.indexOf(':')) as TabKind;
}

export function titleOf(tabId: TabId): string {
  return registry[kindOf(tabId)].title(tabId);
}

export function iconOf(tabId: TabId): ComponentType<{ className?: string }> {
  return registry[kindOf(tabId)].icon;
}
