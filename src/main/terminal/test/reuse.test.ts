// 终端复用：空闲判定、挑哪个会话复用、换目录只改 shell 的当前目录（不再新开窗口）。
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  app: new Map<string, () => void>(),
  spawn: vi.fn(),
  directory: vi.fn(),
  check: vi.fn(),
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    existsSync: (path: Parameters<typeof actual.existsSync>[0]) =>
      path === '/bin/bash' ? state.systemBash : actual.existsSync(path),
  };
});
vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, fn: (...args: unknown[]) => unknown) => mocks.handlers.set(name, fn),
  },
  app: {
    on: (name: string, fn: () => void) => mocks.app.set(name, fn),
    getPath: () => state.root,
    isPackaged: false,
    getAppPath: () => state.root,
  },
}));
vi.mock('node-pty', () => ({ spawn: mocks.spawn }));
vi.mock('../../ipc', () => ({ checkWorkspaceSender: mocks.check }));
vi.mock('../../workspace/api', async () => {
  const { z } = await import('zod');
  return {
    idSchema: z.uuid(),
    projectLocation: (id: unknown) => ({ kind: 'local', path: mocks.directory(id) }),
  };
});

import { registerTerminalIpc } from '..';
import { changeDirectoryCommand, IDLE_MS, isIdle, pickReusable } from '../reuse';

const state = vi.hoisted(() => ({ root: '', systemBash: true }));

registerTerminalIpc();
const owner = Object.assign(new EventEmitter(), { id: 1, send: vi.fn(), isDestroyed: () => false });
const invoke = (name: string, ...args: unknown[]) =>
  mocks.handlers.get(`terminal:${name}`)!({ sender: owner }, ...args);
const projectId = randomUUID();
let pty: {
  write: ReturnType<typeof vi.fn>;
  resize: ReturnType<typeof vi.fn>;
  kill: ReturnType<typeof vi.fn>;
};

beforeAll(() => {
  state.root = mkdtempSync(join(tmpdir(), 'tiAgent-terminal-reuse-'));
});

beforeEach(() => {
  mocks.app.get('will-quit')!();
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.stubGlobal('process', { ...process, platform: 'win32' });
  for (const name of ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'])
    vi.stubEnv(name, state.root);
  rmSync(state.root, { recursive: true, force: true });
  mkdirSync(join(state.root, 'Git', 'bin'), { recursive: true });
  writeFileSync(join(state.root, 'Git', 'bin', 'bash.exe'), '');
  state.systemBash = true;
  mocks.directory.mockReturnValue('E:\\项目');
  pty = { write: vi.fn(), resize: vi.fn(), kill: vi.fn() };
  mocks.spawn.mockReturnValue({
    ...pty,
    onData: vi.fn(),
    onExit: vi.fn(),
  });
});

afterEach(() => {
  mocks.app.get('will-quit')!();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterAll(() => rmSync(state.root, { recursive: true, force: true }));

describe('复用的判定', () => {
  it('活着且一段时间没动静才算空闲；结束了的会话不能复用', () => {
    const now = 10_000;
    expect(isIdle({ id: 'a', cwd: '/p', lastActivity: now - IDLE_MS, exitCode: null }, now)).toBe(
      true,
    );
    expect(isIdle({ id: 'a', cwd: '/p', lastActivity: now - 10, exitCode: null }, now)).toBe(false);
    expect(isIdle({ id: 'a', cwd: '/p', lastActivity: now - IDLE_MS * 10, exitCode: 0 }, now)).toBe(
      false,
    );
  });

  it('目录已经对着的优先，其次是最近动过的那个；没有空闲的就返回 null', () => {
    const now = 100_000;
    const idle = { lastActivity: now - 5_000, exitCode: null };
    const busy = { lastActivity: now - 10, exitCode: null };
    expect(
      pickReusable(
        [
          { id: 'a', cwd: '/other', ...idle },
          { id: 'b', cwd: '/p', ...idle },
        ],
        '/p',
        now,
      )?.id,
    ).toBe('b');
    expect(pickReusable([{ id: 'a', cwd: '/other', ...idle }], '/p', now)?.id).toBe('a');
    expect(pickReusable([{ id: 'a', cwd: '/p', ...busy }], '/p', now)).toBeNull();
  });

  it('换目录：目录不同才发命令，路径带空格与引号也要安全', () => {
    expect(changeDirectoryCommand('/p', '/p')).toBe('');
    expect(changeDirectoryCommand('/p', '/other dir')).toBe("cd -- '/other dir'\n");
    expect(changeDirectoryCommand('/p', "/it's")).toBe("cd -- '/it'\\''s'\n");
  });
});

describe('取终端：能复用就别新开窗口', () => {
  it('有空闲会话就复用；目录不同只改 shell 的当前目录，不新开窗口', async () => {
    await invoke('create', projectId, randomUUID());
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
    // 安静一会儿：会话算空闲。
    vi.advanceTimersByTime(IDLE_MS + 10);

    const reused = await invoke('acquire', projectId, 'E:\\项目\\子目录');
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
    expect(reused).toMatchObject({ id: expect.any(String) });
    expect(pty.write).toHaveBeenCalledWith("cd -- 'E:\\项目\\子目录'\n");

    // 目录一样：什么都不用发。
    pty.write.mockClear();
    await invoke('acquire', projectId, 'E:\\项目\\子目录');
    expect(pty.write).not.toHaveBeenCalled();
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
  });

  it('没有空闲会话就新开一个', async () => {
    await invoke('create', projectId, randomUUID());
    // 刚动过：不算空闲。
    const second = await invoke('acquire', projectId, 'E:\\项目');
    expect(mocks.spawn).toHaveBeenCalledTimes(2);
    expect(second).toMatchObject({ id: expect.any(String) });
  });
});
