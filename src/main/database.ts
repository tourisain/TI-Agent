import Database from 'better-sqlite3';
import { app } from 'electron';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';

let database: Database.Database | null = null;

const schema: string[] = [
  // 课表与日历。
  `CREATE TABLE IF NOT EXISTS timetable_sync (
    semester TEXT PRIMARY KEY,
    last_synced_at TEXT NOT NULL,
    semester_start TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS timetable_lessons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    semester TEXT NOT NULL,
    source_id TEXT NOT NULL,
    course_code TEXT NOT NULL,
    course_name TEXT NOT NULL,
    class_name TEXT,
    teacher TEXT,
    campus TEXT,
    classroom TEXT,
    weekday INTEGER NOT NULL,
    start_period INTEGER NOT NULL,
    end_period INTEGER NOT NULL,
    periods_text TEXT NOT NULL,
    weeks_text TEXT NOT NULL,
    week_numbers TEXT NOT NULL,
    credits REAL,
    note TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_timetable_lessons_semester_day ON timetable_lessons(semester, weekday, start_period)`,
  `CREATE TABLE IF NOT EXISTS calendar_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    start_at TEXT NOT NULL,
    end_at TEXT NOT NULL,
    location TEXT,
    color TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_calendar_events_time ON calendar_events(start_at, end_at)`,
  // 工作区：条目身份以路径为主，只有项目建行；笔记不落库。
  // 远程连接：项目条目经 remote_id 指向这里，local_path 存远程绝对路径（POSIX）。
  // TI Agent 不保存任何 SSH 凭据：密钥、端口与跳板由 ssh 自己按 ~/.ssh/config 解析。
  `CREATE TABLE IF NOT EXISTS remotes (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    host TEXT NOT NULL,
    port INTEGER,
    key_path TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_remotes_host ON remotes(host, port)`,
  `CREATE TABLE IF NOT EXISTS workspace_entries (
    id TEXT PRIMARY KEY,
    parent_id TEXT REFERENCES workspace_entries(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    local_path TEXT,
    remote_id TEXT REFERENCES remotes(id) ON DELETE RESTRICT,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS workspace_parent ON workspace_entries(parent_id)`,
  `CREATE TABLE IF NOT EXISTS workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `INSERT OR IGNORE INTO workspace_entries (id, parent_id, name, kind, local_path, updated_at)
    VALUES ('00000000-0000-4000-8000-000000000001', NULL, '归档', 'folder', NULL, '2026-10-07T00:00:00.000Z')`,
  // TODO：个人待办缓存。
  `CREATE TABLE IF NOT EXISTS todo_items (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    data TEXT NOT NULL,
    read_at TEXT,
    notice_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_todo_owner ON todo_items(owner)`,
  // 会话索引：完整记录是 Pi 的 JSONL 会话文件（file 列）；项目即 kind='project' 的条目，
  // 会话自带工作目录（通用会话是 chat-sessions 下的私有目录），cwd 为 NULL 时按条目 local_path 解析。
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    project_id TEXT REFERENCES workspace_entries(id) ON DELETE SET NULL,
    cwd TEXT,
    file TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '新对话',
    message_count INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    pinned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    provider_id TEXT,
    model TEXT,
    effort TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_visibility ON sessions(project_id, archived, pinned, updated_at DESC)`,
  // 远程通知：服务端下发的通知存在本机，本地是真相源。已读状态只存本地，不回传服务端。
  `CREATE TABLE IF NOT EXISTS remote_notifications (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    href TEXT,
    severity TEXT NOT NULL DEFAULT 'info',
    actions TEXT,
    created_at TEXT NOT NULL,
    received_at TEXT NOT NULL,
    read_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_remote_notifications_created ON remote_notifications(created_at DESC)`,
];

const createConsentRecords = `CREATE TABLE IF NOT EXISTS consent_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document TEXT NOT NULL,
  revision TEXT NOT NULL,
  app_version TEXT NOT NULL,
  accepted_at TEXT NOT NULL
)`;

export const SCHEMA_VERSION = 9;

/** 退出流程已经关过库：此后仍在飞的异步收尾不该再新开一个没人关的句柄。 */
let closedForShutdown = false;

export function getDatabase(): Database.Database {
  if (database) return database;
  if (closedForShutdown) throw new Error('数据库已关闭（应用正在退出）');
  const dir = app.getPath('userData');
  mkdirSync(dir, { recursive: true });
  const db = new Database(join(dir, 'ti-agent.db'));
  try {
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    const version = db.pragma('user_version', { simple: true }) as number;
    if (version !== 0 && version !== SCHEMA_VERSION)
      throw new Error('数据库格式不受支持，请使用当前版本创建的数据目录');
    db.transaction(() => {
      for (const statement of schema) db.exec(statement);
      db.exec(createConsentRecords);
      db.pragma(`user_version = ${SCHEMA_VERSION}`);
    })();
  } catch (error) {
    db.close();
    throw error;
  }
  database = db;
  return db;
}

/** 备份等功能会关了再开，所以默认仍可重开；只有退出流程传 forShutdown。 */
export function closeDatabase(options: { forShutdown?: boolean } = {}): void {
  database?.close();
  database = null;
  if (options.forShutdown) closedForShutdown = true;
}
