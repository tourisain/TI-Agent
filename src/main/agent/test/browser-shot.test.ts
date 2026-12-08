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

import { fillFailure, fitShotSize, keySpec, SHOT_JPEG_QUALITY, SHOT_MAX_EDGE } from '../browser';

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

describe('keySpec（按键 → CDP 事件）', () => {
  it('单个字符给出完整按键描述', () => {
    expect(keySpec('b')).toEqual({ key: 'b', code: 'KeyB', keyCode: 66, modifiers: 0, text: 'b' });
  });

  it('组合键带修饰位掩码，且不再插入字符', () => {
    const spec = keySpec('Control+A');
    expect(spec).toMatchObject({ key: 'A', code: 'KeyA', keyCode: 65, modifiers: 2 });
    expect(spec?.text).toBeUndefined();
  });

  it('Shift 只翻字母大小写，特殊键不插字符', () => {
    expect(keySpec('Shift+a')).toMatchObject({ key: 'A', text: 'A', modifiers: 8 });
    expect(keySpec('Shift+Tab')).toMatchObject({ key: 'Tab', code: 'Tab', modifiers: 8 });
    expect(keySpec('Shift+Tab')?.text).toBeUndefined();
  });

  it('回车带 \\r：不给字符的话表单不会提交', () => {
    expect(keySpec('Enter')).toMatchObject({ key: 'Enter', keyCode: 13, text: '\r' });
    expect(keySpec('Control+Enter')?.text).toBeUndefined();
  });

  it('键名大小写不敏感，空格与方向键都认', () => {
    expect(keySpec('space')).toMatchObject({ key: ' ', code: 'Space', text: ' ' });
    expect(keySpec('arrowdown')).toMatchObject({ key: 'ArrowDown', keyCode: 40 });
  });

  it('认不出的键名返回 null，不退化成只打一个字符', () => {
    expect(keySpec('Hyper+Q')).toBeNull();
    expect(keySpec('NotAKey')).toBeNull();
    expect(keySpec('')).toBeNull();
  });

  it('非 ASCII 单字符照原样插入（没有虚拟键码）', () => {
    expect(keySpec('中')).toMatchObject({ key: '中', keyCode: 0, text: '中' });
  });
});
