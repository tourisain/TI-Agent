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
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { AuditEvent } from '../../shared/permissions';
import { logMainError } from '../main-log';

/** 审计写失败只记一次日志：目录不可写时每条操作都会失败。 */
let auditFailureLogged = false;

/** 上一次做过跨天清理的日期：readdir 不必每次工具调用都跑一遍。 */
let lastPruneDay: string | null = null;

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

/**
 * 单日审计的体积上限：超了从最旧的一端裁，并在开头留一条说明。
 *
 * 这里不再按「条数」裁剪。原来默认只留最新 10 条：一次跑十几条命令，前面的记录就被
 * 静默删掉 —— 用户以为全程留痕，实际只剩最后 10 条，被拒绝的命令更是完全看不见。
 * 审计的价值在完整，所以改成按天 + 按字节：一天 8 MB 足够记下几万条操作。
 */
export const AUDIT_DAY_MAX_BYTES = 8 * 1024 * 1024;

/** 保留几天的审计。 */
const AUDIT_KEEP_DAYS = 7;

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
    const file = auditFile();
    appendFileSync(file, `${JSON.stringify(full)}\n`, 'utf8');
    // 「保留全部」时什么都不删：用户自己要的追溯能力。
    if (!auditKeepAll()) {
      // 平时只看一眼文件大小（一次 stat），超上限才读整份重写；
      // 原来每次工具调用都要把 7 天的日志全读、全解析、全排序再写回。
      if (statSync(file).size > AUDIT_DAY_MAX_BYTES) pruneDay(file, AUDIT_DAY_MAX_BYTES);
      // 跨天清理按天做一次就够：readdir 不必每次工具调用都来一遍。
      const today = new Date().toISOString().slice(0, 10);
      if (lastPruneDay !== today) {
        lastPruneDay = today;
        pruneOldDays();
      }
    }
  } catch (error) {
    // 磁盘满了或目录没了：审计尽力而为，但失败要留痕 —— 否则「审计丢了」是静默的。
    // 同一个进程只记一次：目录不可写时每条操作都会失败，刷屏反而把别的现场挤掉。
    if (!auditFailureLogged) {
      auditFailureLogged = true;
      logMainError('[audit] 审计写入失败（后续同类失败不再重复记录）', error);
    }
  }
  return full;
}

/**
 * 只保留最新的 keep 条：其余从磁盘上删掉（不占地方，也别让审计无限涨）。
 *
 * 「保留全部」打开时什么都不做 —— 用户自己要求留着的。
 *
 * 按天从新到旧读，够数就不再读更早的文件：原来每次工具调用都要把 7 天的日志
 * 全读、全解析、全排序再重写一遍（模型每调一次工具就重来一次）。
 * 文件类（带改前原文、能回滚的）留得久一点 —— 回滚靠的就是它。
 */
export function pruneAudit(dayMaxBytes = AUDIT_DAY_MAX_BYTES): void {
  if (auditKeepAll()) return;
  try {
    const directory = auditDirectory();
    if (!existsSync(directory)) return;
    for (const file of readdirSync(directory)) {
      if (!file.endsWith('.jsonl')) continue;
      pruneDay(join(directory, file), dayMaxBytes);
    }
    pruneOldDays();
  } catch {
    // 裁剪失败就留着旧记录：审计多几条总比丢了好。
  }
}

/** 最近 AUDIT_KEEP_DAYS 天的日期（UTC，与文件名一致）。 */
function keepDays(): string[] {
  const days: string[] = [];
  for (let back = 0; back < AUDIT_KEEP_DAYS; back += 1)
    days.push(new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10));
  return days;
}

/** 删掉保留期之外的文件。 */
function pruneOldDays(): void {
  const directory = auditDirectory();
  const days = keepDays();
  for (const file of readdirSync(directory)) {
    if (!file.endsWith('.jsonl')) continue;
    if (days.includes(file.slice(0, -'.jsonl'.length))) continue;
    rmSync(join(directory, file), { force: true });
  }
}

/**
 * 单个文件超上限时从头裁到上限以内，并在开头留一条说明。
 *
 * 空的或只剩空白的文件直接删掉 —— 原来裁完之后还会写回一个换行，
 * 留下 1 字节的空文件（几天的目录里都能看到）。
 */
function pruneDay(file: string, limit: number): void {
  let lines: string[];
  try {
    lines = readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => line.trim());
  } catch {
    return;
  }
  if (lines.length === 0) {
    rmSync(file, { force: true });
    return;
  }
  const kept: string[] = [];
  let used = 0;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]!;
    const size = Buffer.byteLength(line) + 1;
    if (used + size > limit) break;
    used += size;
    kept.push(line);
  }
  const dropped = lines.length - kept.length;
  if (dropped === 0) return;
  const marker: AuditEvent = {
    id: randomUUID(),
    time: new Date().toISOString(),
    sessionId: null,
    tool: 'prune',
    target: file,
    allowed: true,
    reason: `超过单日 ${Math.round(limit / 1048576)} MB 上限，最旧的 ${dropped} 条已裁掉`,
  };
  // kept 里是文件里原有的 JSON 行（不再二次转义），marker 是新生成的对象。
  writeFileSync(file, `${[JSON.stringify(marker), ...kept.reverse()].join('\n')}\n`, 'utf8');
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
  // 同一毫秒写入的多条事件时间相同：按文件内顺序倒过来，保证最新的在前。
  events.reverse();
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
  if (!event.path) return { ok: false, message: '这条记录没有文件路径（命令类操作无法回滚）' };
  if (event.before === undefined)
    return {
      ok: false,
      message: event.beforeHash
        ? '这条记录只存了哈希（文件较大或含密钥，内容没有落进审计），无法回滚：请用版本控制或备份'
        : '这条记录没有可回滚的文件原文（命令类操作无法回滚）',
    };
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
