// 强制更新前的自动备份：把对话、笔记、工作目录与技能复制到工作目录下的「更新备份」文件夹。
//
// 与 backup.ts 的手动导出同源（数据库快照 + 工作目录 + 技能），区别只有两点：
//   1. 不弹框，落点固定在 <工作目录>/更新备份/<版本>-<时间>/；
//   2. 失败不阻断更新 —— 备份是为了「万一」，不是为了卡住用户。
import { cp, lstat, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { app } from 'electron';
import { builtinSkillsDirectory } from '../agent/skills';
import { cacheDirectoryNames } from '../cache';
import { getDatabase } from '../database';
import { availablePath, storageDirectory } from '../storage';

export interface UpdateBackupResult {
  status: 'saved' | 'skipped' | 'failed';
  /** 备份目录的绝对路径；status 为 saved 时有效。 */
  path?: string;
  /** 没复制成功的顶层条目名。 */
  skipped?: string[];
  reason?: string;
}

/** 数据库走 VACUUM INTO 取一致快照；-wal/-shm 属于当前连接，跟着复制只会得到不自洽的副本。 */
const databaseFiles = new Set([
  'ti-agent.db',
  'ti-agent.db-wal',
  'ti-agent.db-shm',
  'ti-agent.db-journal',
]);

/** 跳过符号链接，包括 Windows 上的 junction（pnpm 的 node_modules 就是）。 */
async function skipLinks(source: string) {
  return !(await lstat(source)).isSymbolicLink();
}

/** 应用数据额外按名字跳过 Chromium 缓存；工作目录里叫 Cache 的目录可能是用户自己的东西。 */
async function skipCacheAndLinks(source: string) {
  if (cacheDirectoryNames.has(basename(source))) return false;
  return skipLinks(source);
}

function backupFolderName(version: string, now: Date) {
  const pad = (value: number) => String(value).padStart(2, '0');
  const date = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-');
  const time = `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  return `更新前备份 ${version} ${date} ${time}`;
}

/** 更新备份最多留几份：每份都含工作目录的完整拷贝，不裁剪迟早把磁盘吃满。 */
const BACKUP_KEEP = 3;

/** 删掉过老的备份：按修改时间从新到旧排，只留最近几份。 */
async function pruneBackups(directory: string): Promise<void> {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    const folders = await Promise.all(
      entries
        .filter((entry) => entry.isDirectory())
        .map(async (entry) => ({
          path: join(directory, entry.name),
          mtime: (await stat(join(directory, entry.name))).mtimeMs,
        })),
    );
    folders.sort((a, b) => b.mtime - a.mtime);
    for (const old of folders.slice(BACKUP_KEEP))
      await rm(old.path, { recursive: true, force: true });
  } catch {
    // 裁剪失败不影响这次更新：多留几份只是占地方。
  }
}

/**
 * 把当前数据备份到 <工作目录>/更新备份/ 下。
 *
 * 备份失败不抛错：更新不能因为备份失败就装不上（那等于谁都更新不了），
 * 但失败要如实上报，让界面告诉用户「这次没备份成」。
 */
export async function backupBeforeUpdate(version: string): Promise<UpdateBackupResult> {
  try {
    const workspace = storageDirectory();
    const backups = join(workspace, '更新备份');
    await mkdir(backups, { recursive: true });
    const destination = availablePath(backups, backupFolderName(version, new Date()), true);

    const dataDirectory = app.getPath('userData');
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

    // 工作目录与 userData 互不相干，各放一层；技能目录整层带走（内置与用户的分不开）。
    //
    // 工作目录不能整层 cp：备份目录就在它里面，Node 会直接拒绝「把目录复制进自己的子目录」。
    // 改成逐项复制内容 —— 备份目录本身在源里，先把它排掉。
    if (existsSync(workspace)) {
      try {
        const target = join(destination, '工作目录');
        await mkdir(target, { recursive: true });
        for (const entry of await readdir(workspace)) {
          // 「更新备份」是备份自己的落点，不复制（否则备份里会再套一层备份）。
          if (entry === '更新备份') continue;
          const source = join(workspace, entry);
          try {
            await cp(source, join(target, entry), { recursive: true, filter: skipLinks });
          } catch {
            skipped.push(entry);
          }
        }
      } catch (error) {
        skipped.push('工作目录');
        console.error('更新前备份：复制工作目录失败', error);
      }
    }
    const skills = builtinSkillsDirectory();
    if (existsSync(skills)) {
      try {
        await cp(skills, join(destination, '技能'), { recursive: true, filter: skipLinks });
      } catch {
        skipped.push('技能');
      }
    }
    // 备份好了才裁旧的：先留后删，裁剪出错也还有新的一份在。
    await pruneBackups(backups);
    return { status: 'saved', path: destination, skipped };
  } catch (error) {
    return {
      status: 'failed',
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
