/**
 * 执行审计：Agent 每次动工具都留一条记录，可追溯、可回滚。
 *
 * 记录写在本机（userData/audit/按天一个 JSONL），不上传。
 * 每条含：时间、会话、工具、目标、放行还是被拦、退出码、耗时，以及改文件前的原文
 * （够小就内联，回滚直接用它写回去）。
 *
 * 落盘是追加的，写失败不抛 —— 审计失败不能把 Agent 的正常操作也带崩。
 */
import { app } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { AuditEvent } from '../../shared/permissions';

/** 原文的哈希：回滚前用它确认文件此后没被改过。 */
export function hashOf(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

function auditDirectory(): string {
  return join(app.getPath('userData'), 'audit');
}

function auditFile(date = new Date()): string {
  const day = date.toISOString().slice(0, 10);
  return join(auditDirectory(), `${day}.jsonl`);
}

/** 默认保留的条数：审计是给人回溯用的，太多反而翻不动。 */
export const AUDIT_KEEP_DEFAULT = 10;

/** 「保留全部」开关：打开后审计不再自动删除（用户自己要的追溯能力）。
 *
 * 标志文件就放在审计目录旁边：开关跟数据放在一起，不去数据库里取。 */
export function auditKeepAll(): boolean {
  return existsSync(join(auditDirectory(), 'keep-all'));
}

/** 打开或关闭「保留全部」。 */
export function setAuditKeepAll(enabled: boolean): boolean {
  const marker = join(auditDirectory(), 'keep-all');
  try {
    mkdirSync(auditDirectory(), { recursive: true });
    if (enabled) writeFileSync(marker, '', 'utf8');
    else rmSync(marker, { force: true });
  } catch {
    // 写不进去就按原样返回：开关没存上，界面不能骗用户。
    return auditKeepAll();
  }
  return enabled;
}

/** 记一条。写失败只吞掉：审计不该让 Agent 的正常操作失败。 */
export function auditWrite(event: Omit<AuditEvent, 'id' | 'time'>): AuditEvent {
  const full: AuditEvent = { id: randomUUID(), time: new Date().toISOString(), ...event };
  try {
    mkdirSync(auditDirectory(), { recursive: true });
    appendFileSync(auditFile(), `${JSON.stringify(full)}\n`, 'utf8');
    pruneAudit();
  } catch {
    // 磁盘满了或目录没了：审计尽力而为。
  }
  return full;
}

/** 读近几天里的全部记录（新的在前）。 */
function readAllAudit(): AuditEvent[] {
  const events: AuditEvent[] = [];
  try {
    if (!existsSync(auditDirectory())) return events;
    for (let back = 0; back < 7; back += 1) {
      const day = new Date(Date.now() - back * 86_400_000);
      const file = join(auditDirectory(), `${day.toISOString().slice(0, 10)}.jsonl`);
      if (!existsSync(file)) continue;
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
          events.push(JSON.parse(line) as AuditEvent);
        } catch {
          // 坏行跳过。
        }
      }
    }
  } catch {
    return events;
  }
  return events.sort((a, b) => b.time.localeCompare(a.time));
}

/**
 * 只保留最新的 keep 条：其余从磁盘上删掉（不占地方，也别让审计无限涨）。
 *
 * 「保留全部」打开时什么都不做 —— 用户自己要求留着的。
 */
export function pruneAudit(keep = AUDIT_KEEP_DEFAULT): void {
  if (auditKeepAll()) return;
  const events = readAllAudit();
  const kept = events.slice(0, keep);
  try {
    // 重写按天的文件：留下的写回去，空的删掉。
    const byDay = new Map<string, string[]>();
    for (const event of kept) {
      const day = event.time.slice(0, 10);
      const lines = byDay.get(day) ?? [];
      lines.push(JSON.stringify(event));
      byDay.set(day, lines);
    }
    for (const file of readdirSync(auditDirectory())) {
      if (!file.endsWith('.jsonl')) continue;
      const day = file.slice(0, -'.jsonl'.length);
      const lines = byDay.get(day);
      if (!lines) rmSync(join(auditDirectory(), file));
      else writeFileSync(join(auditDirectory(), file), `${lines.join('\n')}\n`, 'utf8');
    }
    for (const [day, lines] of byDay) {
      const file = join(auditDirectory(), `${day}.jsonl`);
      if (!existsSync(file)) writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
    }
  } catch {
    // 裁剪失败就留着旧记录：审计多几条总比丢了好。
  }
}

/** 读最近的若干条（新的在前）。只读最近几天的文件，够回溯用。 */
export function auditList(limit = 100): AuditEvent[] {
  const events: AuditEvent[] = [];
  try {
    if (!existsSync(auditDirectory())) return events;
    const days = new Set<string>();
    for (let back = 0; back < 7; back += 1) {
      const day = new Date(Date.now() - back * 86_400_000);
      days.add(day.toISOString().slice(0, 10));
    }
    for (const day of days) {
      const file = join(auditDirectory(), `${day}.jsonl`);
      if (!existsSync(file)) continue;
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
          events.push(JSON.parse(line) as AuditEvent);
        } catch {
          // 坏行跳过。
        }
      }
    }
  } catch {
    return events;
  }
  return events.sort((a, b) => b.time.localeCompare(a.time)).slice(0, limit);
}

/**
 * 回滚一次文件改动：把审计里记的「改前原文」写回去。
 *
 * 只回滚有原文、且此后没被再改过的记录 —— 文件若已被后续改动覆盖，就不动它，
 * 免得回滚把新改动冲掉。
 */
export function auditRollback(id: string): { ok: boolean; message: string } {
  const event = auditList(500).find((item) => item.id === id);
  if (!event) return { ok: false, message: '找不到这条记录' };
  if (!event.path || event.before === undefined)
    return { ok: false, message: '这条记录没有可回滚的文件原文（命令类操作无法回滚）' };
  if (event.afterHash) {
    let current: string;
    try {
      current = readFileSync(event.path, 'utf8');
    } catch {
      return { ok: false, message: '文件已不存在，无法回滚' };
    }
    if (hashOf(current) !== event.afterHash)
      return { ok: false, message: '文件在此之后又被改过，不回滚以免覆盖新改动' };
  }
  try {
    writeFileSync(event.path, event.before, 'utf8');
    auditWrite({
      sessionId: event.sessionId,
      tool: 'rollback',
      target: event.path,
      path: event.path,
      allowed: true,
      reason: `回滚 ${event.time} 的改动`,
    });
    return { ok: true, message: `已回滚 ${event.path}` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '回滚失败' };
  }
}
