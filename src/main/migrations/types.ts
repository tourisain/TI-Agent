import type Database from 'better-sqlite3';

export interface MigrationContext {
  userData: string;
  /** 系统钥匙串加解密（Electron safeStorage）；测试里换成明文。 */
  seal: { encrypt(text: string): Buffer; decrypt(data: Buffer): string };
}

export interface Migration {
  from: number;
  /**
   * 迁一步。可返回「事务提交后执行」的动作：写盘这类回滚不了的副作用放这里，
   * 事务失败时就不会留下改了一半的外部文件。
   */
  run(db: Database.Database, context: MigrationContext): void | (() => void);
}
