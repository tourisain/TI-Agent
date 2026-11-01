// 会话里生成的文件登记进资料页：只登记本轮变更里真实存在的文件，父链由资料树按路径算。
import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { getDatabase } from '../database';

/**
 * 把本轮变更的文件登记进资料页。返回真正登记的绝对路径。
 *
 * 只登记文件：目录由资料树扫磁盘时自己列出。文件已经不在磁盘上（删掉了）也不登记，
 * 否则资料页里会留下打不开的条目。父链不在这里算 —— 资料树按路径自己挂到对应目录下。
 * 登记要赶在回合结束推给渲染层之前：渲染层收到会话终态就刷新目录树，那时这些行得已经在库里。
 */
export async function registerTurnFiles(cwd: string, paths: string[]): Promise<string[]> {
  const db = getDatabase();
  const registered: string[] = [];
  for (const path of paths) {
    const target = resolve(cwd, path);
    const info = await stat(target).catch(() => undefined);
    if (!info?.isFile()) continue;
    const now = new Date().toISOString();
    const existing = db
      .prepare('SELECT id FROM workspace_entries WHERE local_path=? AND remote_id IS NULL')
      .get(target) as { id: string } | undefined;
    if (existing)
      db.prepare('UPDATE workspace_entries SET updated_at=? WHERE id=?').run(now, existing.id);
    else
      db.prepare(
        `INSERT INTO workspace_entries (id, parent_id, name, kind, local_path, remote_id, updated_at)
         VALUES (?, NULL, ?, 'file', ?, NULL, ?)`,
      ).run(randomUUID(), basename(target), target, now);
    registered.push(target);
  }
  return registered;
}
