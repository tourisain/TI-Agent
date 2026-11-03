import { contextBridge, ipcRenderer } from 'electron';
import type { Locale } from '../shared/i18n';
import type { ScreenWatchResult } from '../shared/screen-watch';

/**
 * 看屏结果窗的桥：只暴露「收结果」「问语言」「关窗」三件事。
 *
 * 这个窗口只显示模型看过的那张图与它说的话，不碰任何别的能力。
 */
contextBridge.exposeInMainWorld('tiPeek', {
  close: () => ipcRenderer.send('screen-peek:close'),
  locale: () => ipcRenderer.invoke('screen-peek:locale') as Promise<Locale>,
  onResult: (listener: (result: ScreenWatchResult) => void) => {
    const subscription = (_event: unknown, result: ScreenWatchResult) => listener(result);
    ipcRenderer.on('screen-peek:result', subscription);
    return () => {
      ipcRenderer.removeListener('screen-peek:result', subscription);
    };
  },
});
