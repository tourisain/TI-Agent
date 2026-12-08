// AI 行为授权：档位语义、判定规则与会话级存储。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => new Map<string, string>());
vi.mock('../../settings/prefs', () => ({
  readSetting: (key: string) => settings.get(key),
  writeSetting: (key: string, value: string) => {
    settings.set(key, value);
  },
}));

import { confirmAction, needsConfirmation, readApprovalMode, writeApprovalMode } from '../approval';

beforeEach(() => settings.clear());

describe('授权档位', () => {
  it('没设置过就是智能授权', () => {
    expect(readApprovalMode('s1')).toBe('auto');
  });

  it('按会话分别记', () => {
    writeApprovalMode('s1', 'ask');
    writeApprovalMode('s2', 'always');
    expect(readApprovalMode('s1')).toBe('ask');
    expect(readApprovalMode('s2')).toBe('always');
    expect(readApprovalMode('s3')).toBe('auto');
  });
});

describe('要不要问用户', () => {
  it('写文件不问（智能授权下）', () => {
    expect(needsConfirmation({ kind: 'write', target: 'C:/work/a.md' })).toBe(false);
    expect(needsConfirmation({ kind: 'edit', target: 'C:/work/a.md' })).toBe(false);
  });

  it('只读命令不问', () => {
    expect(needsConfirmation({ kind: 'bash', target: 'ls -la' })).toBe(false);
    expect(needsConfirmation({ kind: 'bash', target: 'pnpm test' })).toBe(false);
  });

  it('引号没闭合的命令一律问（路径边界判定会失效）', () => {
    expect(needsConfirmation({ kind: 'bash', target: 'python -c "print(1)' })).toBe(true);
    expect(needsConfirmation({ kind: 'bash', target: "grep 'abc file" })).toBe(true);
  });

  it('有副作用的命令要问', () => {
    for (const command of [
      'rm -rf build',
      'npm install left-pad',
      'git push origin main',
      'curl https://example.com/a.zip -o a.zip',
      'mv a b',
    ])
      expect(needsConfirmation({ kind: 'bash', target: command }), command).toBe(true);
  });
});

describe('闸门', () => {
  it('始终授权：直接放行', async () => {
    writeApprovalMode('s1', 'always');
    await expect(
      confirmAction('s1', { kind: 'bash', target: 'rm -rf build' }),
    ).resolves.toBeUndefined();
  });

  it('智能授权：写文件与只读命令放行，带副作用的命令要用户点头', async () => {
    writeApprovalMode('s1', 'auto');
    await expect(
      confirmAction('s1', { kind: 'write', target: 'C:/work/a.md' }),
    ).resolves.toBeUndefined();
    await expect(confirmAction('s1', { kind: 'bash', target: 'ls -la' })).resolves.toBeUndefined();
    // 没有界面可问时按不批准处理：工具调用失败，而不是悄悄放行。
    await expect(confirmAction('s1', { kind: 'bash', target: 'rm -rf build' })).rejects.toThrow(
      '用户没有批准这个操作',
    );
  });

  it('主动询问：写文件也要问', async () => {
    writeApprovalMode('s1', 'ask');
    await expect(confirmAction('s1', { kind: 'write', target: 'C:/work/a.md' })).rejects.toThrow(
      '用户没有批准这个操作',
    );
  });

  it('没有会话（内部调用）不拦：没人可问', async () => {
    await expect(
      confirmAction(null, { kind: 'bash', target: 'rm -rf build' }),
    ).resolves.toBeUndefined();
  });
});
