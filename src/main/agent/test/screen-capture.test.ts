// 截屏：授权闸门与临时目录清理。
// 画面会随请求发给模型服务商，屏幕上的密钥与私密文档都跟着走 —— 闸门必须真的拦得住。
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const execFile = vi.fn();
vi.mock('node:child_process', () => ({
  execFile: (file: string, args: string[], options: unknown, callback: unknown) =>
    execFile(file, args, options, callback),
}));

const confirmAction = vi.fn(async (_sessionId?: unknown, _action?: unknown) => {});
vi.mock('../approval', () => ({
  confirmAction: (sessionId: unknown, action: unknown) => confirmAction(sessionId, action),
}));

import { createScreenCaptureTool } from '../screen-capture';

function screenDirs(): number {
  return readdirSync(tmpdir()).filter((name) => name.startsWith('ti-agent-screen-')).length;
}

beforeEach(() => {
  execFile.mockReset();
  confirmAction.mockReset();
  confirmAction.mockResolvedValue(undefined);
});

describe('截图工具', () => {
  it('没获批准就不截图', async () => {
    confirmAction.mockRejectedValueOnce(new Error('用户没有批准这个操作'));
    const tool = createScreenCaptureTool('s-1');
    const result = await tool.execute('call-1', {}, undefined, undefined, {} as never);
    expect(execFile).not.toHaveBeenCalled();
    expect((result.content[0] as { text: string }).text).toContain('用户没有批准');
  });

  it('截屏前先过授权闸门', async () => {
    confirmAction.mockRejectedValueOnce(new Error('用户没有批准这个操作'));
    const tool = createScreenCaptureTool('s-1');
    await tool.execute('call-1', {}, undefined, undefined, {} as never);
    expect(confirmAction).toHaveBeenCalledWith('s-1', { kind: 'screen', target: '整屏' });
  });

  it('临时目录用完即删：截图不该留在 %TEMP% 里', async () => {
    const before = screenDirs();
    confirmAction.mockRejectedValueOnce(new Error('用户没有批准这个操作'));
    const tool = createScreenCaptureTool('s-1');
    await tool.execute('call-1', {}, undefined, undefined, {} as never);
    expect(screenDirs()).toBe(before);
  });
});
