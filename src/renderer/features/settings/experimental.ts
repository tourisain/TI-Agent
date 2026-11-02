// 试验功能开关镜像：侧栏入口与设置管理区共用，切换即时反映，无需重新挂载。
import { create } from 'zustand';
import { EXPERIMENT_KEYS, type ExperimentKey, type ExperimentState } from '../../../shared/api';

interface ExperimentalStore {
  /** null = 尚未读到，开关保持禁用避免闪烁出错误默认值。 */
  state: ExperimentState | null;
  load: () => Promise<void>;
  set: (key: ExperimentKey, value: boolean) => Promise<void>;
}

// 全部关闭：按键表生成，加子项时不会漏掉一处。
const allOff = Object.fromEntries(EXPERIMENT_KEYS.map((key) => [key, false])) as ExperimentState;
let loading: Promise<void> | null = null;

export const useExperimental = create<ExperimentalStore>((set, get) => ({
  state: null,

  load: () => {
    if (get().state !== null) return Promise.resolve();
    if (!loading) {
      loading = (async () => {
        // 浏览器预览没有 preload：视为全关，仅剩设置区的静态说明。
        if (!window.tiAgent) {
          set({ state: allOff });
          return;
        }
        try {
          set({ state: await window.tiAgent.settings.getExperiments() });
        } catch {
          // 读失败不当成"全关"缓存住：那会让一次启动抖动（IPC 还没就绪）把试验项整个变成关的，
          // 而且不会自愈 —— 用户看不出开关是"关"还是"没读到"。保持未读到，下次 load() 再试。
          set({ state: null });
          loading = null;
        }
      })();
    }
    return loading;
  },

  // 乐观更新 + 失败回滚；错误抛给设置区展示。
  set: async (key, value) => {
    const previous = get().state;
    if (!previous) return;
    set({ state: { ...previous, [key]: value } });
    try {
      set({ state: await window.tiAgent!.settings.setExperiment(key, value) });
    } catch {
      set({ state: previous });
      throw new Error('试验功能设置保存失败，请重试。');
    }
  },
}));

/** 子项的实际可用性：总开关与子项都开启。未读到时按关闭处理。 */
export function useExperimentEnabled(key: Exclude<ExperimentKey, 'master'>): boolean {
  return useExperimental((store) => Boolean(store.state?.master && store.state[key]));
}
