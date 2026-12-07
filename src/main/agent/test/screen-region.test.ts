// 区域截图的纯逻辑：坐标换算、边界裁剪、文件名与 PNG 头。
// 真开窗、真抓桌面不在这一层测 —— 跑不动，也不该跑。
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
  app: { isPackaged: true },
  desktopCapturer: { getSources: async () => [] },
  ipcMain: {
    handle: () => undefined,
    on: () => undefined,
    removeHandler: () => undefined,
    removeAllListeners: () => undefined,
  },
  screen: {
    getPrimaryDisplay: () => ({
      id: 1,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      scaleFactor: 1,
    }),
  },
}));
vi.mock('../media', () => ({
  stageChatMedia: () => ({ id: 'id', name: '截图.png' }),
}));

import { clampRegion, pngSize, regionFileName, regionScale } from '../screen-region';

/** 只够读出宽高的 PNG 头。 */
function pngHeader(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

describe('区域截图', () => {
  it('屏幕坐标换算成图片像素：系数是图片宽除屏幕宽', () => {
    expect(regionScale(3840, 1920)).toBe(2);
    expect(regionScale(1920, 1920)).toBe(1);
    expect(regionScale(2560, 1920)).toBeCloseTo(1.3333, 4);
    // 屏幕宽读不出来时按 1:1 处理，别把选区算没。
    expect(regionScale(1920, 0)).toBe(1);
  });

  it('选区出界时裁回图片范围', () => {
    const size = { width: 200, height: 100 };
    expect(clampRegion({ x: 10, y: 20, width: 100, height: 50 }, size)).toEqual({
      x: 10,
      y: 20,
      width: 100,
      height: 50,
    });
    expect(clampRegion({ x: 150, y: 80, width: 100, height: 50 }, size)).toEqual({
      x: 150,
      y: 80,
      width: 50,
      height: 20,
    });
    expect(clampRegion({ x: -20, y: -10, width: 40, height: 30 }, size)).toEqual({
      x: 0,
      y: 0,
      width: 20,
      height: 20,
    });
    expect(clampRegion({ x: 300, y: 200, width: 40, height: 30 }, size)).toEqual({
      x: 200,
      y: 100,
      width: 0,
      height: 0,
    });
  });

  it('截图文件名带 .png 后缀（附件分流只看扩展名）', () => {
    const name = regionFileName(new Date(2026, 11, 8, 5, 44, 7));
    expect(name).toBe('截图-20261208-054407.png');
    expect(name.endsWith('.png')).toBe(true);
  });

  it('PNG 头里能读出宽高，不是 PNG 或不完整就返回空', () => {
    expect(pngSize(pngHeader(800, 600))).toEqual({ width: 800, height: 600 });
    expect(pngSize(Buffer.from('not a png'))).toBeNull();
    expect(pngSize(pngHeader(10, 10).subarray(0, 12))).toBeNull();
  });
});
