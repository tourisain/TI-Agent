// 截屏：授权闸门、GDI+ 脚本参数、失败重试。
// 画面会随请求发给模型服务商，屏幕上的密钥与私密文档都跟着走 —— 闸门必须真的拦得住。
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  /** 让 PowerShell 失败（模拟策略拦截、锁屏等）。 */
  fail: false,
  /** 让命令成功但不产出文件。 */
  skipWrite: false,
  calls: 0,
  args: [] as string[][],
}));

vi.mock('node:child_process', () => ({
  execFile: (
    _file: string,
    args: string[],
    _options: unknown,
    callback: (error: Error | null) => void,
  ) => {
    state.calls += 1;
    state.args.push(args);
    if (state.fail) {
      callback(new Error('boom'));
      return;
    }
    const script = args[args.length - 1] ?? '';
    // 脚本里的路径是 JSON.stringify 过的：抠出来还原，写到同一个位置。
    const match = script.match(/Save\("((?:[^"\\]|\\.)*)"/);
    if (match && !state.skipWrite) {
      const target = JSON.parse('"' + match[1] + '"') as string;
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, Buffer.from('png'));
    }
    callback(null);
  },
}));

const confirmAction = vi.fn(async (_sessionId?: unknown, _action?: unknown) => {});
vi.mock('../approval', () => ({
  confirmAction: (sessionId: unknown, action: unknown) => confirmAction(sessionId, action),
}));

import { createScreenCaptureTool, grabScript, grabScreenToFile } from '../screen-capture';

/** 第 N 次调用交给 PowerShell 的脚本。 */
function scriptAt(index: number): string {
  return state.args[index]?.at(-1) ?? '';
}

beforeEach(() => {
  state.fail = false;
  state.skipWrite = false;
  state.calls = 0;
  state.args = [];
  confirmAction.mockReset();
  confirmAction.mockResolvedValue(undefined);
});

describe('GDI+ 抓屏', () => {
  it('局部区域用模型给的物理像素坐标，取整后原样传，不按 DPI 再放大', () => {
    const script = grabScript('C:\\tmp\\a.png', { x: 1.4, y: 2.6, width: 0, height: 10 }, 'png');
    expect(script).toContain('Rectangle(1, 3, 1, 10)');
    expect(script).toContain('ImageFormat]::Png');
    expect(script).not.toContain('SystemInformation');
    // 不设 DPI 感知的话，系统会把物理坐标当逻辑像素再乘一次缩放倍数。
    expect(script).toContain('SetProcessDPIAware');
    // screen_elements 给的也是物理像素：再乘一次缩放倍数就会截到别的地方。
    expect(grabScript('b.png', { x: 1200, y: 800, width: 100, height: 50 }, 'png')).toContain(
      'Rectangle(1200, 800, 100, 50)',
    );
    expect(grabScript('x.jpg', { x: 0, y: 0, width: 5, height: 5 }, 'jpeg')).toContain(
      'ImageFormat]::Jpeg',
    );
  });

  it('整屏交给系统算 VirtualScreen（物理像素，多显示器混合缩放也正确）', () => {
    const script = grabScript('c.png', null, 'png');
    expect(script).toContain('[System.Windows.Forms.SystemInformation]::VirtualScreen');
    expect(script).not.toContain('Rectangle(');
    // 整屏也要 DPI 感知：否则模型看的图是 1707 宽的缩放版，它给的 region 坐标会差 1.5 倍。
    expect(script).toContain('SetProcessDPIAware');
  });

  it('调用时带 -ExecutionPolicy Bypass；失败会重试一次再抛错', async () => {
    await grabScreenToFile('C:/tmp/out.png', { x: 0, y: 0, width: 10, height: 10 }, 'png');
    expect(state.args[0]).toContain('-ExecutionPolicy');
    expect(state.args[0]).toContain('Bypass');

    state.calls = 0;
    state.fail = true;
    await expect(
      grabScreenToFile('C:/tmp/out.png', { x: 0, y: 0, width: 10, height: 10 }, 'png'),
    ).rejects.toThrow('截图失败');
    expect(state.calls).toBe(2);
  });

  it('命令成功但没产出文件时也算失败（不能让模型收到空图）', async () => {
    state.skipWrite = true;
    await expect(
      grabScreenToFile('C:/tmp/none.png', { x: 0, y: 0, width: 10, height: 10 }, 'png'),
    ).rejects.toThrow('没拿到图片');
    expect(state.calls).toBe(2);
  });

  it('整屏不传矩形也能抓（走 VirtualScreen）', async () => {
    await grabScreenToFile('C:/tmp/all.png', null, 'png');
    expect(scriptAt(0)).toContain('VirtualScreen');
  });
});

describe('截图工具', () => {
  it('没获批准就不抓屏', async () => {
    confirmAction.mockRejectedValueOnce(new Error('用户没有批准这个操作'));
    const tool = createScreenCaptureTool('s-1');
    const result = await tool.execute('call-1', {}, undefined, undefined, {} as never);
    expect(state.calls).toBe(0);
    expect((result.content[0] as { text: string }).text).toContain('用户没有批准');
  });

  it('截屏前先过授权闸门，整屏与局部各自写明', async () => {
    const tool = createScreenCaptureTool('s-1');
    await tool.execute('call-1', {}, undefined, undefined, {} as never);
    expect(confirmAction).toHaveBeenCalledWith('s-1', { kind: 'screen', target: '整屏' });
    await tool.execute(
      'call-2',
      { region: { x: 1, y: 2, width: 3, height: 4 } },
      undefined,
      undefined,
      {} as never,
    );
    expect(confirmAction).toHaveBeenLastCalledWith('s-1', {
      kind: 'screen',
      target: '局部区域（1, 2 起 3×4）',
    });
  });

  it('抓到的画面直接进工具结果', async () => {
    const tool = createScreenCaptureTool('s-1');
    const result = await tool.execute('call-1', {}, undefined, undefined, {} as never);
    expect((result.content[1] as { mimeType: string }).mimeType).toBe('image/png');
    expect((result.content[1] as { data: string }).data).toBe(
      Buffer.from('png').toString('base64'),
    );
  });

  it('抓不到时如实说，不返回一张空图', async () => {
    state.fail = true;
    const tool = createScreenCaptureTool('s-1');
    const result = await tool.execute('call-1', {}, undefined, undefined, {} as never);
    expect(result.content).toHaveLength(1);
    expect((result.content[0] as { text: string }).text).toContain('截图失败');
  });
});
