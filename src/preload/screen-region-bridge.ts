import { ipcRenderer } from 'electron';
import type { ScreenRegionApi, ScreenRegionResult } from '../shared/screen-region';

/** 主窗口用的入口：点一下开始框选。 */
export const screenRegion: ScreenRegionApi = {
  start: (): Promise<ScreenRegionResult> =>
    ipcRenderer.invoke('screen-region:start') as Promise<ScreenRegionResult>,
};
