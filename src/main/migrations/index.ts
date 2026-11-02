import { copyFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { Migration, MigrationContext } from './types';
import { v6tov7 } from './v6tov7';
import { v7tov8 } from './v7tov8';
import { v8tov9 } from './v8tov9';

const migrations: Migration[] = [
  { from: 6, run: v6tov7 },
  { from: 7, run: v7tov8 },
  { from: 8, run: v8tov9 },
];

/** 每一步改动的文件：迁移前整份备份，任何一步失败都整体还原。 */
const touchedFiles = ['ti-agent.db', 'llm-providers.bin'];

export class UnsupportedDataVersionError extends Error {
  constructor(version: number) {
    super(
      `本机数据来自过旧的 TI Agent 版本（数据格式 v${version}），无法自动升级。请在条款页用「从备份恢复」把旧数据放回，或把数据目录改名后重新打开（会从空白数据开始）。`,
    );
    this.name = 'UnsupportedDataVersionError';
  }
}

/** 把已有数据逐级迁到 target；新安装（没有数据库或 user_version 为 0）不迁移。返回执行的步数。 */
export function runMigrations(context: MigrationContext, target: number): number {
  const path = join(context.userData, 'ti-agent.db');
  if (!existsSync(path)) return 0;
  const db = new Database(path);
  try {
    const version = db.pragma('user_version', { simple: true }) as number;
    if (version === 0 || version === target) return 0;
    if (version > target) throw new Error('数据库由更新版本的 TI Agent 创建，请升级到最新版本');
    const steps: Migration[] = [];
    for (let from = version; from < target; from++) {
      const step = migrations.find((migration) => migration.from === from);
      if (!step) throw new UnsupportedDataVersionError(version);
      steps.push(step);
    }
    db.pragma('wal_checkpoint(TRUNCATE)');
    const backups = touchedFiles
      .map((name) => join(context.userData, name))
      .filter((file) => existsSync(file))
      .map((file) => {
        copyFileSync(file, `${file}.migrating`);
        return file;
      });
    try {
      for (const step of steps) {
        // 迁移返回的动作在事务提交之后才跑：写盘等回滚不了的副作用不能夹在事务中间。
        const afterCommit = db.transaction(() => {
          const task = step.run(db, context);
          db.pragma(`user_version = ${step.from + 1}`);
          return task;
        })();
        if (typeof afterCommit === 'function') afterCommit();
      }
    } catch (error) {
      db.close();
      for (const file of backups) copyFileSync(`${file}.migrating`, file);
      throw error;
    } finally {
      for (const file of backups) rmSync(`${file}.migrating`, { force: true });
    }
    return steps.length;
  } finally {
    if (db.open) db.close();
  }
}
