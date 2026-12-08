// 截屏：授权闸门、GDI+ 脚本参数、失败重试。
// 画面会随请求发给模型服务商，屏幕上的密钥与私密文档都跟着走 —— 闸门必须真的拦得住。
import { writeFileSync } from 'node:fs';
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
    if (match && !state.skipWrite)
      writeFileSync(JSON.parse('"' + match[1] + '"'), Buffer.from('png'));
    callback(null);
  },
}));

vi.mock('electron', () => ({
  screen: {
    getAllDisplays: () => [
      { bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
      { bounds: { x: 1920, y: 0, width: 1280, height: 1024 } },
    ],
  },
}));

const confirmAction = vi.fn(async (_sessionId?: unknown, _action?: unknown) => {});
vi.mock('../approval', () => ({
  confirmAction: (sessionId: unknown, action: unknown) => confirmAction(sessionId, action),
}));

import {
  createScreenCaptureTool,
  grabScript,
  grabScreenToFile,
  virtualBounds,
} from '../screen-capture';

beforeEach(() => {
  state.fail = false;
  state.skipWrite = false;
  state.calls = 0;
  state.args = [];
  confirmAction.mockReset();
  confirmAction.mockResolvedValue(undefined);
});

describe('GDI+ 抓屏', () => {
  it('脚本只带取整后的数字、路径走 JSON.stringify，且不加载 System.Windows.Forms', () => {
    const script = grabScript('C:\\tmp\\a.png', { x: 1.4, y: 2.6, width: 0, height: 10 }, 'png');
    expect(script).toContain('Rectangle(1, 3, 1, 10)');
    expect(script).toContain('ImageFormat]::Png');
    expect(script).not.toContain('System.Windows.Forms');
    expect(grabScript('x.jpg', { x: 0, y: 0, width: 5, height: 5 }, 'jpeg')).toContain(
      'ImageFormat]::Jpeg',
    );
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

  it('整屏取所有显示器的并集（多屏也是 VirtualScreen 语义）', () => {
    expect(virtualBounds()).toEqual({ x: 0, y: 0, width: 3200, height: 1080 });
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
