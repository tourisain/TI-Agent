// 内核沙箱：profile 生成与可用性判定。
import { describe, expect, it } from 'vitest';
import { seatbeltProfile } from '../sandbox-seatbelt';
import { prepareKernelSandbox } from '../kernel-sandbox';

describe('macOS Seatbelt profile', () => {
  it('工作区档允许写项目目录，只读档不允许', () => {
    const writable = seatbeltProfile('/Users/me/proj', true);
    expect(writable).toContain('(deny file-write*)');
    expect(writable).toContain('(allow file-write* (subpath "/Users/me/proj"))');
    const readonly = seatbeltProfile('/Users/me/proj', false);
    expect(readonly).not.toContain('/Users/me/proj');
    expect(readonly).toContain('(allow file-write* (subpath "/private/tmp"))');
  });

  it('路径里的引号与反斜杠要转义', () => {
    expect(seatbeltProfile('/Users/me/a"b\\c', true)).toContain('a\\"b\\\\c');
  });
});

describe('内核沙箱准备', () => {
  it('完全档按用户要求不加限制，不启用内核沙箱', async () => {
    const status = await prepareKernelSandbox('/tmp/probe', 'full');
    expect(status.available).toBe(false);
    expect(status.reason).toContain('完全档');
  });

  it('不受限档同样不启用内核沙箱', async () => {
    const status = await prepareKernelSandbox('/tmp/probe', 'unrestricted');
    expect(status.available).toBe(false);
    expect(status.reason).toContain('不受限档');
  });

  it('不支持的平台给出原因，不静默失败', async () => {
    if (process.platform === 'win32') return;
    const status = await prepareKernelSandbox('/tmp/probe', 'workspace');
    expect(status.available).toBe(false);
    expect(status.reason).toBeTruthy();
  });
});
