import type Database from 'better-sqlite3';

/**
 * 新增远程通知表：服务端下发的通知存在本机，本地是真相源。
 *
 * 表结构与当前 schema 保持一致（database.ts 里同一份建表语句），两边必须同源。
 */
export function v8tov9(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS remote_notifications (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    href TEXT,
    severity TEXT NOT NULL DEFAULT 'info',
    actions TEXT,
    created_at TEXT NOT NULL,
    received_at TEXT NOT NULL,
    read_at TEXT
  )`);
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_remote_notifications_created
     ON remote_notifications(created_at DESC)`,
  );
}
