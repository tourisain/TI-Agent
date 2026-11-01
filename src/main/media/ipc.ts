import { ipcMain, type WebContents } from 'electron';
import { watch, type FSWatcher } from 'node:fs';
import { z } from 'zod';
import { checkWorkspaceSender } from '../ipc';
import { listMedia, openMedia, mediaPreviewUrl, mediaRoot } from './api';

const id = z.string().min(1).max(4096);
const subscribers = new Set<WebContents>();
let watcher: FSWatcher | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

/** 存储目录有变动时推一次「视频已变」，界面据此重扫列表。 */
function watchMedia(client: WebContents): void {
  if (!subscribers.has(client)) {
    subscribers.add(client);
    client.once('destroyed', () => {
      subscribers.delete(client);
      if (subscribers.size) return;
      clearTimeout(timer);
      watcher?.close();
      watcher = undefined;
    });
  }
  if (!watcher)
    try {
      watcher = watch(mediaRoot(), { recursive: true, persistent: false }, () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          for (const subscriber of subscribers)
            if (!subscriber.isDestroyed()) subscriber.send('media:changed');
        }, 300);
      });
    } catch {
      /* 目录还不存在：下次列表面板打开时再看。 */
    }
}

export function registerMediaIpc(): void {
  ipcMain.handle('media:list', (event) => {
    checkWorkspaceSender(event);
    watchMedia(event.sender);
    return listMedia();
  });
  ipcMain.handle('media:open', async (event, value) => {
    checkWorkspaceSender(event);
    await openMedia(id.parse(value));
  });
  ipcMain.handle('media:preview-url', async (event, value) => {
    checkWorkspaceSender(event);
    return mediaPreviewUrl(id.parse(value));
  });
}
