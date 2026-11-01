import type Database from 'better-sqlite3';

/**
 * 删掉功能下线后遗留的死表与死列：Canvas 课程/资料缓存、校园邮箱缓存、
 * 水源话题、通知中心的历史表，以及 workspace_entries 的 source_id 列。
 * 这些表与列已无任何写入方（Canvas/邮箱/水源/通知中心功能均已下线），
 * 留着只会让「这个软件还在连哪些服务」这件事看不出来。
 */
export function v7tov8(db: Database.Database): void {
  // 表可能压根没建过（新装或早期版本），DROP IF EXISTS 保证可重复执行。
  const tables = [
    'canvas_courses',
    'canvas_sources',
    'mail_accounts',
    'mail_folders',
    'mail_messages',
    'shuiyuan_topics',
    'notifications',
    'notification_refreshes',
  ];
  for (const table of tables) db.exec(`DROP TABLE IF EXISTS ${table}`);
  // source_id 只在 workspace_entries 上，是 Canvas 资料引用专属的列。
  const columns = db.prepare('PRAGMA table_info(workspace_entries)').all() as {
    name: string;
  }[];
  if (!columns.some((column) => column.name === 'source_id')) return;
  try {
    // SQLite 3.35+ 支持直接删列；数据与外键都不受影响。
    db.exec('ALTER TABLE workspace_entries DROP COLUMN source_id');
  } catch {
    // 老 SQLite 不支持 DROP COLUMN：走「建新表 → 拷数据 → 换名」。
    // 新表先不带外键 —— 自引用外键会指向旧表名，DROP 旧表时
    // ON DELETE CASCADE 会把子条目连带删掉；换名后再补回外键。
    const hasRemotes = db
      .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='remotes'")
      .get() as { n: number };
    const remoteRef = hasRemotes.n
      ? 'remote_id TEXT REFERENCES remotes(id) ON DELETE RESTRICT'
      : 'remote_id TEXT';
    db.exec(`CREATE TABLE workspace_entries_v8 (
      id TEXT PRIMARY KEY,
      parent_id TEXT,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      local_path TEXT,
      remote_id TEXT,
      updated_at TEXT NOT NULL
    )`);
    db.exec(`INSERT INTO workspace_entries_v8 (id, parent_id, name, kind, local_path, remote_id, updated_at)
      SELECT id, parent_id, name, kind, local_path, remote_id, updated_at FROM workspace_entries`);
    db.exec('DROP TABLE workspace_entries');
    db.exec('ALTER TABLE workspace_entries_v8 RENAME TO workspace_entries');
    db.exec(`CREATE TABLE workspace_entries_final (
      id TEXT PRIMARY KEY,
      parent_id TEXT REFERENCES workspace_entries(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      local_path TEXT,
      ${remoteRef},
      updated_at TEXT NOT NULL
    )`);
    db.exec(`INSERT INTO workspace_entries_final (id, parent_id, name, kind, local_path, remote_id, updated_at)
      SELECT id, parent_id, name, kind, local_path, remote_id, updated_at FROM workspace_entries`);
    db.exec('DROP TABLE workspace_entries');
    db.exec('ALTER TABLE workspace_entries_final RENAME TO workspace_entries');
    db.exec('CREATE INDEX IF NOT EXISTS workspace_parent ON workspace_entries(parent_id)');
  }
}
