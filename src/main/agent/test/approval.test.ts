// AI 行为授权：档位语义、判定规则与会话级存储。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => new Map<string, string>());
const sandbox = vi.hoisted(() => ({ tier: 'workspace' }));
vi.mock('../../settings/prefs', () => ({
  readSetting: (key: string) => settings.get(key),
  writeSetting: (key: string, value: string) => {
    settings.set(key, value);
  },
  savedSandboxTier: () => sandbox.tier,
}));

import {
  confirmationDetail,
  confirmAction,
  needsConfirmation,
  readApprovalMode,
  writeApprovalMode,
} from '../approval';

beforeEach(() => {
  settings.clear();
  sandbox.tier = 'workspace';
});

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

  it('不受限档一律不问，切回别的档自动恢复（闸门不能被永久关掉）', () => {
    writeApprovalMode('s1', 'auto');
    sandbox.tier = 'unrestricted';
    expect(readApprovalMode('s1')).toBe('always');
    sandbox.tier = 'workspace';
    expect(readApprovalMode('s1')).toBe('auto');
    // 用户自己手动设的「始终」不能被档位切换抹掉。
    writeApprovalMode('s2', 'always');
    sandbox.tier = 'read-only';
    expect(readApprovalMode('s2')).toBe('always');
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

describe('确认卡片的原因与影响', () => {
  it('按命令说出具体做了什么、会坏掉什么', () => {
    expect(confirmationDetail({ kind: 'bash', target: 'rm -rf build' })).toBe(
      '删除文件或目录：删掉的内容不进回收站，无法撤销。',
    );
    expect(confirmationDetail({ kind: 'bash', target: 'git push origin main' })).toContain(
      '改写历史',
    );
    expect(confirmationDetail({ kind: 'bash', target: 'npm i left-pad' })).toContain(
      'node_modules',
    );
  });

  it('写文件与截屏也说清影响', () => {
    expect(confirmationDetail({ kind: 'write', target: 'C:/work/a.md' })).toContain('不保留备份');
    expect(confirmationDetail({ kind: 'screen', target: '整屏' })).toContain('模型服务商');
  });

  it('只因为引号没闭合才问的命令：说清判断依据，不编造副作用', () => {
    expect(confirmationDetail({ kind: 'bash', target: 'python -c "print(1)' })).toContain(
      '引号没有闭合',
    );
  });

  it('没有已知副作用的命令返回 null', () => {
    expect(confirmationDetail({ kind: 'bash', target: 'ls -la' })).toBeNull();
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
