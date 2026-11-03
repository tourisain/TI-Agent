// 采集页的桥：只给离屏采集窗口用的一条窄通道。
//
// 刻意不给它主窗口那套 tiAgent API —— 采集页要的能力只有「发事件、收命令」，
// 少给一分就少一分攻击面。
import { contextBridge, ipcRenderer } from 'electron';
import type { CaptureCommand, CaptureEvent } from '../shared/screen-watch';

contextBridge.exposeInMainWorld('tiCapture', {
  send: (event: CaptureEvent) => ipcRenderer.send('screen-watch:event', event),
  onCommand: (listener: (command: CaptureCommand) => void) => {
    const subscription = (_event: unknown, command: CaptureCommand) => listener(command);
    ipcRenderer.on('screen-watch:command', subscription);
    return () => {
      ipcRenderer.removeListener('screen-watch:command', subscription);
    };
  },
});
