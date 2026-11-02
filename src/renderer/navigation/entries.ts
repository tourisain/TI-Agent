// 功能入口的单一真源：侧栏、折叠后标题栏图标与设置 › 通用 的显示开关都读这里。
// 首页固定显示，不在此列表。
import { CalendarClock, FolderOpen, Images } from 'lucide-react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { translate } from '../../shared/i18n';
import { useLocaleStore } from '../app/i18n';

export type NavEntryId = 'sources' | 'tasks' | 'media';

export const navEntries: Array<{
  id: NavEntryId;
  label: string;
  /** 语言包里的键：界面语言切换时跟着变。 */
  labelKey: string;
  icon: typeof FolderOpen;
}> = [
  { id: 'sources', label: '资料', labelKey: 'nav.sources', icon: FolderOpen },
  { id: 'tasks', label: '任务', labelKey: 'nav.tasks', icon: CalendarClock },
  { id: 'media', label: '视图', labelKey: 'nav.media', icon: Images },
];

/** 入口的当前语言标签：英文包里没有就用中文原文。 */
export function navEntryLabel(entry: { label: string; labelKey: string }): string {
  return translate(useLocaleStore.getState().locale, entry.labelKey, entry.label);
}

export const useNavEntryPrefs = create<{
  hidden: NavEntryId[];
  setVisible: (id: NavEntryId, visible: boolean) => void;
}>()(
  persist(
    (set) => ({
      hidden: [],
      setVisible: (id, visible) =>
        set((state) => ({
          hidden: visible
            ? state.hidden.filter((item) => item !== id)
            : [...new Set([...state.hidden, id])],
        })),
    }),
    { name: 'ti-agent.nav-entries', partialize: (state) => ({ hidden: state.hidden }) },
  ),
);

/** 功能入口是否可用：目前所有入口都常驻，保留这个判断口以备将来再有试验功能。 */
export function useNavEntryAvailable(): (id: NavEntryId) => boolean {
  return () => true;
}

export function useVisibleNavEntries() {
  const hidden = useNavEntryPrefs((state) => state.hidden);
  const available = useNavEntryAvailable();
  return navEntries.filter((entry) => available(entry.id) && !hidden.includes(entry.id));
}
