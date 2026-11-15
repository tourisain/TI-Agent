// 本机占用：内存取进程指标，磁盘按目录量。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ root: '', workspace: '', sessions: '' }));

vi.mock('electron', () => ({
  app: {
    getPath: () => state.root,
    // 工作集单位是 KB。
    getAppMetrics: () => [
      { type: 'Browser', memory: { workingSetSize: 100 } },
      { type: 'Renderer', memory: { workingSetSize: 50 } },
    ],
  },
  ipcMain: { handle: vi.fn() },
  session: { defaultSession: {} },
}));
vi.mock('../ipc', () => ({ checkWorkspaceSender: vi.fn() }));
vi.mock('../storage', () => ({ storageDirectory: () => state.workspace }));
vi.mock('../agent/pi', () => ({ piSessionsDir: () => state.sessions }));

import { localUsage } from '../usage';

beforeEach(() => {
  state.root = mkdtempSync(join(tmpdir(), 'tiAgent-usage-'));
  state.workspace = join(state.root, 'workspace');
  state.sessions = join(state.root, 'sessions');
  mkdirSync(state.workspace, { recursive: true });
  mkdirSync(state.sessions, { recursive: true });
  writeFileSync(join(state.root, 'a.bin'), Buffer.alloc(1000));
  writeFileSync(join(state.sessions, 's.jsonl'), Buffer.alloc(500));
});

afterEach(() => rmSync(state.root, { recursive: true, force: true }));

it('内存是各进程工作集之和，磁盘按目录量', async () => {
  const usage = await localUsage();
  expect(usage.memoryBytes).toBe((100 + 50) * 1024);
  expect(usage.processCount).toBe(2);
  expect(usage.disk.sessionsBytes).toBe(500);
  expect(usage.disk.workspaceBytes).toBe(0);
  expect(usage.disk.appDataBytes).toBe(1500);
});

it('目录不存在按 0 计，不让统计整体失败', async () => {
  state.sessions = join(state.root, '没有这个目录');
  const usage = await localUsage();
  expect(usage.disk.sessionsBytes).toBe(0);
});
