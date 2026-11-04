// 内置浏览器窗口的桥：地址栏与几个按钮。
import { contextBridge, ipcRenderer } from 'electron';

export interface BrowserState {
  url: string;
  title: string;
  canGoBack: boolean;
}

contextBridge.exposeInMainWorld('tiBrowser', {
  back: () => ipcRenderer.send('browser:back'),
  forward: () => ipcRenderer.send('browser:forward'),
  navigate: (url: string) => ipcRenderer.send('browser:navigate', url),
  onState: (listener: (state: BrowserState) => void) => {
    const subscription = (_event: unknown, state: BrowserState) => listener(state);
    ipcRenderer.on('browser:state', subscription);
    return () => {
      ipcRenderer.removeListener('browser:state', subscription);
    };
  },
  openExternal: () => ipcRenderer.send('browser:open-external'),
  reload: () => ipcRenderer.send('browser:reload'),
});
