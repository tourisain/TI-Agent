import { contextBridge, ipcRenderer } from 'electron';

/**
 * 任务状态条的桥：只暴露「收状态」「叫主窗口」「收起」三件事。
 *
 * 这个窗口只显示任务状态，不碰任何别的能力。
 */
export interface TaskStripState {
  state: 'idle' | 'running' | 'awaiting-approval' | 'done' | 'failed' | 'stale';
  /** 状态的中文说法（主进程给的，页面不自己翻译）。 */
  label: string;
  /** 一句话的细节（在等什么、成没成）。 */
  detail: string;
  /** 这一轮最后的回复；没有就是空串（这时窗口收回到一行高）。 */
  reply: string;
}

contextBridge.exposeInMainWorld('tiTaskStrip', {
  close: () => ipcRenderer.send('task-strip:close'),
  focus: () => ipcRenderer.invoke('task-strip:focus') as Promise<boolean>,
  onState: (listener: (state: TaskStripState) => void) => {
    const subscription = (_event: unknown, state: TaskStripState) => listener(state);
    ipcRenderer.on('task-strip:state', subscription);
    return () => {
      ipcRenderer.removeListener('task-strip:state', subscription);
    };
  },
});
