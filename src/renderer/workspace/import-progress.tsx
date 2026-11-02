// 导入本地文件时的进度提示：已导入几个、共几个，并能中途取消。
//
// 取消由主进程在文件之间检查 —— 复制是异步的，主进程这会儿还能收到取消请求；
// 取消后已导入的文件会回滚，不留半截状态。
import { create } from 'zustand';
import { Button } from '../components/ui/button';
import type { ImportProgressEvent } from '../../shared/api';
import { t } from '../app/i18n';

interface ImportState {
  done: number;
  total: number;
  name: string;
}

const useImportProgress = create<{
  state: ImportState | null;
  apply: (event: ImportProgressEvent) => void;
  reset: () => void;
}>((set) => ({
  state: null,
  apply: (event) =>
    set({
      state: event.cancelled ? null : { done: event.done, total: event.total, name: event.name },
    }),
  reset: () => set({ state: null }),
}));

/** 跑一次导入并把进度报出来；导入结束（或取消）后收摊。 */
export async function runImportWithProgress(parentId: string | null): Promise<void> {
  const stop = window.tiAgent!.workspace.onImportProgress((event) =>
    useImportProgress.getState().apply(event),
  );
  try {
    await window.tiAgent!.workspace.importFiles(parentId);
  } finally {
    stop();
    useImportProgress.getState().reset();
  }
}

/** 进度卡片：挂在 AppShell 上，导入时才出现。 */
export function ImportProgressCard() {
  const state = useImportProgress((value) => value.state);
  if (!state) return null;
  return (
    <div
      aria-live="polite"
      className="pointer-events-auto fixed bottom-4 right-4 z-[70] flex items-center gap-3 rounded-window bg-surface px-4 py-3 text-13 text-ink shadow-overlay"
    >
      <span className="max-w-64 truncate">
        {t('auto.ee00a0ad', '正在导入 {{0}}/{{1}}{{2}}', {
          0: state.done,
          1: state.total,
          2: state.name ? `：${state.name}` : '',
        })}
      </span>
      <Button
        onClick={() => void window.tiAgent?.workspace.cancelImport()}
        size="sm"
        variant="ghost"
      >
        {t('auto.2cd0f3be', '取消')}
      </Button>
    </div>
  );
}
