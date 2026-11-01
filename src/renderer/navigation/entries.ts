// 功能入口的单一真源：侧栏、折叠后标题栏图标与设置 › 通用 的显示开关都读这里。
// 首页固定显示，不在此列表。
import { CalendarClock, FolderOpen, Images } from 'lucide-react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type NavEntryId = 'sources' | 'tasks' | 'media';

export const navEntries: Array<{
  id: NavEntryId;
  label: string;
  icon: typeof FolderOpen;
}> = [
  { id: 'sources', label: '资料', icon: FolderOpen },
  { id: 'tasks', label: '任务', icon: CalendarClock },
  { id: 'media', label: '视图', icon: Images },
];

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
