// 覆盖层窗口的桥：只给「要画面」「交回结果」「取消」三件事。
//
// 这个窗口只负责框选与标注，不碰任何别的能力 —— 少给一分就少一分攻击面。
import { contextBridge, ipcRenderer } from 'electron';
import type {
  ScreenRegionOverlayBridge,
  ScreenRegionOverlayPayload,
  ScreenRegionOverlayState,
} from '../shared/screen-region';

const overlay: ScreenRegionOverlayBridge = {
  ready: () => ipcRenderer.send('screen-region:overlay-ready'),
  onState: (listener) => {
    const subscription = (_event: unknown, state: ScreenRegionOverlayState) => listener(state);
    ipcRenderer.on('screen-region:overlay-state', subscription);
    return () => {
      ipcRenderer.removeListener('screen-region:overlay-state', subscription);
    };
  },
  submit: (payload: ScreenRegionOverlayPayload) =>
    ipcRenderer.invoke('screen-region:overlay-submit', payload) as Promise<boolean>,
  cancel: () => ipcRenderer.send('screen-region:overlay-cancel'),
};

contextBridge.exposeInMainWorld('tiScreenRegion', overlay);
