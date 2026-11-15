// 本机占用：设置 › 通用 的「本机资源」面板要用的数字。
//
// 内存取 Electron 的进程指标（各进程的工作集），磁盘靠扫目录。
// 这里只统计不清理 —— 清理在缓存面板与各自的淘汰逻辑里。
import { app, ipcMain } from 'electron';
import { existsSync } from 'node:fs';
import type { LocalUsage, UsageDisk } from '../shared/usage';
import { treeBytes } from './cache';
import { checkWorkspaceSender } from './ipc';
import { piSessionsDir } from './agent/pi';
import { storageDirectory } from './storage';

/** 量一个目录占多少字节；目录不存在按 0 计。 */
async function bytesOf(directory: string): Promise<number> {
  if (!existsSync(directory)) return 0;
  return treeBytes(directory).catch(() => 0);
}

/** 内存：各进程工作集之和。工作集是「现在真占着的」，不是申请过的。 */
export function memoryUsage(): { memoryBytes: number; processCount: number } {
  const metrics = app.getAppMetrics();
  return {
    memoryBytes: metrics.reduce((sum, metric) => sum + metric.memory.workingSetSize * 1024, 0),
    processCount: metrics.length,
  };
}

/** 磁盘：应用数据、工作目录与其中的对话记录。 */
export async function diskUsage(): Promise<UsageDisk> {
  return {
    appDataBytes: await bytesOf(app.getPath('userData')),
    workspaceBytes: await bytesOf(storageDirectory()),
    sessionsBytes: await bytesOf(piSessionsDir()),
  };
}

export async function localUsage(): Promise<LocalUsage> {
  return { ...memoryUsage(), disk: await diskUsage() };
}

export function registerUsageIpc(): void {
  ipcMain.handle('usage:local', (event) => {
    checkWorkspaceSender(event);
    return localUsage();
  });
}
