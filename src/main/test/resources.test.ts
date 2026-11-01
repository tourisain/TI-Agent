import { afterEach, describe, expect, it, vi } from 'vitest';
import { shell } from 'electron';
import { workspaceFilePath } from '../workspace/api';
import { copyResourceToProject, openResourceFile } from '../resources';

vi.mock('electron', () => ({
  app: { getPath: () => 'temp' },
  shell: { openPath: vi.fn() },
}));
vi.mock('node:fs/promises', () => ({ mkdtemp: vi.fn(), rm: vi.fn() }));
vi.mock('../mail/api', () => ({ readMailMessage: vi.fn(), saveMailAttachment: vi.fn() }));
vi.mock('../workspace/api', () => ({ importWorkspaceFiles: vi.fn(), workspaceFilePath: vi.fn() }));
vi.mock('../storage', () => ({ diskName: (name: string) => name.replace(/[/\\]/g, '_') }));

const parentId = 'a03d4e01-ae55-4168-8572-ef88cb9f2e10';
afterEach(() => vi.resetAllMocks());

describe('copyResourceToProject', () => {
  it('rejects raw paths before accessing a resource', async () => {
    await expect(
      copyResourceToProject({
        parentId,
        source: { type: 'workspace', id: parentId },
      }),
    ).rejects.toThrow();
  });
});

describe('openResourceFile', () => {
  it('workspace 引用解析到本地路径后交给 shell.openPath（系统默认应用）', async () => {
    vi.mocked(workspaceFilePath).mockResolvedValue('C:/ws/b.pptx');
    await openResourceFile({ type: 'workspace', id: parentId });
    expect(vi.mocked(shell.openPath).mock.calls.at(-1)).toEqual(['C:/ws/b.pptx']);
  });

  it('shell.openPath 返回错误串时抛出', async () => {
    vi.mocked(shell.openPath).mockResolvedValue('没有关联的应用');
    await expect(openResourceFile({ type: 'workspace', id: parentId })).rejects.toThrow(
      '没有关联的应用',
    );
    expect(shell.openPath).toHaveBeenCalledTimes(1);
  });
});
