// 浏览器截图的尺寸上限：纯计算，不需要真的截图。
import { describe, expect, it, vi } from 'vitest';

// browser.ts 在模块加载时就会摸 electron 与 ipcMain，这里只测纯函数。
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => process.cwd() },
  BrowserWindow: class {},
  WebContentsView: class {},
  ipcMain: { on: () => {}, handle: () => {}, removeHandler: () => {} },
  shell: { openExternal: async () => {} },
  session: { fromPartition: () => ({}) },
  nativeImage: { createFromPath: () => ({}) },
}));
vi.mock('../../settings/prefs', () => ({ readSetting: () => undefined, writeSetting: () => {} }));

import { fillFailure, fitShotSize, SHOT_JPEG_QUALITY, SHOT_MAX_EDGE } from '../browser';

describe('fitShotSize', () => {
  it('长边不超上限时返回 null（保持原来的 PNG 行为）', () => {
    expect(fitShotSize(800, 600)).toBeNull();
    expect(fitShotSize(1568, 900)).toBeNull();
  });

  it('超限时按长边等比缩放到上限', () => {
    expect(fitShotSize(3136, 1800)).toEqual({ width: 1568, height: 900 });
    expect(fitShotSize(1000, 3136)).toEqual({ width: 500, height: 1568 });
  });

  it('极端细长的图至少留 1px，不会缩成 0', () => {
    expect(fitShotSize(20000, 10)).toEqual({ width: 1568, height: 1 });
  });

  it('尺寸非法时不当成需要缩放', () => {
    expect(fitShotSize(0, 0)).toBeNull();
  });

  it('常量与阈值', () => {
    expect(SHOT_MAX_EDGE).toBe(1568);
    expect(SHOT_JPEG_QUALITY).toBe(80);
  });
});

describe('fillFailure（填字失败的真实原因）', () => {
  it('找不到元素与不能填字分开说', () => {
    expect(fillFailure('not-found', 3, '字')).toContain('没找到编号 3');
    expect(fillFailure('not-editable', 3, '字')).toContain('不能填字');
  });

  it('下拉没有选项时带出要选的值', () => {
    expect(fillFailure('no-option', 2, '乙')).toContain('乙');
  });

  it('其余情况说明是页面改写了值，不谎称成功', () => {
    expect(fillFailure('mismatch', 1, '字')).toContain('没填成功');
  });
});
