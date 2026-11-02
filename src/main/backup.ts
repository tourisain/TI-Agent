import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { cp, lstat, mkdir, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, isAbsolute, join, relative } from 'node:path';
import type { BackupResult } from '../shared/backup';
import { builtinSkillsDirectory } from './agent/skills';
import { cacheDirectoryNames } from './cache';
import { getDatabase } from './database';
import { closeDatabase } from './database';
import { checkWorkspaceSender } from './ipc';
import { availablePath, storageDirectory } from './storage';

// 数据库走 VACUUM INTO 取一致快照；-wal/-shm 属于当前连接，跟着复制只会得到不自洽的副本。
const databaseFiles = new Set([
  'ti-agent.db',
  'ti-agent.db-wal',
  'ti-agent.db-shm',
  'ti-agent.db-journal',
]);

function backupFolderName(now: Date) {
  const pad = (value: number) => String(value).padStart(2, '0');
  const date = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-');
  return `TI Agent 备份 ${date} ${pad(now.getHours())}-${pad(now.getMinutes())}`;
}

/** child 是否就在 parent 里面（含它本身）；同级不算。 */
function isInside(parent: string, child: string) {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * 跳过符号链接，包括 Windows 上的 junction（pnpm 的 node_modules 就是）：实测没有开发者模式时
 * 复刻链接直接 EPERM，会连累整个顶层条目一个文件都复制不出来；而链接指向的内容本就不在这一层。
 */
async function skipLinks(source: string) {
  return !(await lstat(source)).isSymbolicLink();
}

/** 应用数据额外按名字跳过 Chromium 缓存（名单与设置里的「缓存占用」共用，见 `cache.ts`）；工作目录里叫 Cache 的目录可能是用户自己的东西。 */
async function skipCacheAndLinks(source: string) {
  if (cacheDirectoryNames.has(basename(source))) return false;
  return skipLinks(source);
}

/** 返回没复制成功的顶层条目名：界面据此如实告知，不假装备份完整。 */
export async function exportUserData(window: BrowserWindow | null): Promise<BackupResult> {
  const options = {
    title: '选择备份保存位置',
    buttonLabel: '导出到这里',
    properties: ['openDirectory', 'createDirectory'],
  } satisfies Electron.OpenDialogOptions;
  const picked = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options);
  const parent = picked.filePaths[0];
  if (picked.canceled || !parent) return { status: 'cancelled' };

  const dataDirectory = app.getPath('userData');
  const workspace = storageDirectory();
  const skills = builtinSkillsDirectory();
  // 目标落在源目录里面会让导出边写边读自己（复制到一半才发现，还会留下半个文件夹）。
  for (const source of [dataDirectory, workspace, skills]) {
    if (isInside(source, parent)) {
      return { status: 'failed', reason: '不能保存到 TI Agent 的数据目录里，请另选一个位置' };
    }
  }

  const destination = availablePath(parent, backupFolderName(new Date()), true);
  const backupData = join(destination, '应用数据');
  await mkdir(backupData, { recursive: true });
  getDatabase().exec(`VACUUM INTO '${join(backupData, 'ti-agent.db').replaceAll("'", "''")}'`);

  const skipped: string[] = [];
  for (const entry of await readdir(dataDirectory)) {
    if (databaseFiles.has(entry)) continue;
    try {
      await cp(join(dataDirectory, entry), join(backupData, entry), {
        recursive: true,
        filter: skipCacheAndLinks,
      });
    } catch {
      skipped.push(entry);
    }
  }

  // 工作目录（默认「文档/TI Agent」）与 userData 互不相干，各放一层，恢复时不会互相覆盖。
  if (existsSync(workspace)) {
    try {
      await cp(workspace, join(destination, '工作目录'), {
        recursive: true,
        filter: skipLinks,
      });
    } catch {
      skipped.push('工作目录');
    }
  }
  // 用户自己写的 Skill 与内置 Skill 同处 ~/.ti-agent/skills，分不开，整层带走。
  if (existsSync(skills)) {
    try {
      await cp(skills, join(destination, '技能'), { recursive: true, filter: skipLinks });
    } catch {
      skipped.push('技能');
    }
  }
  return { status: 'exported', path: destination, skipped };
}

/**
 * 从备份目录恢复：把备份里的应用数据、工作目录与技能放回原位。
 *
 * 存在的理由：数据格式对不上时（装了旧版本又升级）应用会拒绝打开数据库，
 * 而用户除了「删库重开」没有别的路 —— 数据就那么没了。这里给一条能回来的路。
 *
 * 恢复前会先把当前数据挪到一边（不是删）：恢复完不对还能自己挪回去。
 */
export async function importUserData(window: BrowserWindow | null): Promise<BackupResult> {
  const options = {
    title: '选择备份目录',
    buttonLabel: '从这里恢复',
    properties: ['openDirectory'],
  } satisfies Electron.OpenDialogOptions;
  const picked = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options);
  const parent = picked.filePaths[0];
  if (picked.canceled || !parent) return { status: 'cancelled' };

  // 备份目录自己带一层「应用数据」；用户可能选到它的上一层，两种都认。
  const source = (await existsSync(join(parent, '应用数据', 'ti-agent.db')))
    ? parent
    : join(parent, backupFolderName(new Date()));
  const sourceData = join(source, '应用数据');
  if (!existsSync(join(sourceData, 'ti-agent.db')))
    return { status: 'failed', reason: '这个目录里没有备份（找不到 应用数据/ti-agent.db）' };

  const dataDirectory = app.getPath('userData');
  const workspace = storageDirectory();
  const skills = builtinSkillsDirectory();
  // 当前数据先挪开：恢复失败时原样还在。
  const stash = join(dataDirectory, `restore-stash-${Date.now()}`);
  await mkdir(stash, { recursive: true });
  const skipped: string[] = [];
  try {
    for (const entry of await readdir(dataDirectory)) {
      if (entry.startsWith('restore-stash-')) continue;
      try {
        await cp(join(dataDirectory, entry), join(stash, entry), {
          recursive: true,
          filter: skipLinks,
        });
      } catch {
        skipped.push(entry);
      }
    }
    // 恢复要覆盖正在用的数据库文件：先把它关掉（应用随后需要重启）。
    closeDatabase();
    for (const entry of await readdir(sourceData)) {
      await cp(join(sourceData, entry), join(dataDirectory, entry), {
        recursive: true,
        force: true,
      });
    }
    if (existsSync(join(source, '工作目录')))
      await cp(join(source, '工作目录'), workspace, { recursive: true, force: true });
    if (existsSync(join(source, '技能')))
      await cp(join(source, '技能'), skills, { recursive: true, force: true });
  } catch (error) {
    return {
      status: 'failed',
      reason: `恢复失败：${error instanceof Error ? error.message : String(error)}。本机原数据仍保留在 ${stash}`,
    };
  }
  return { status: 'restored', path: source, skipped };
}

/** 导出只在条款接受页被调用：拒绝条款的用户也要能先把自己的数据拿走。 */
export function registerBackupIpc() {
  ipcMain.handle('backup:export', (event) => {
    checkWorkspaceSender(event);
    return exportUserData(BrowserWindow.fromWebContents(event.sender));
  });
  ipcMain.handle('backup:import', (event) => {
    checkWorkspaceSender(event);
    return importUserData(BrowserWindow.fromWebContents(event.sender));
  });
}
