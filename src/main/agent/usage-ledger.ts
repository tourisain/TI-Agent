// 本机用量统计：从内核的会话记录（JSONL）里把每次模型回复的 token 用量汇总出来。
//
// 为什么扫记录而不在热路径上自己记账：漏记一次就少一截，而记录本身就是权威数据 ——
// 扫一遍就能得到今天、累计与按模型的明细，也不用改数据库 schema。
import { closeSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { UsageEntry, UsageModelRow, UsageSummary, UsageTotals } from '../../shared/usage';

/** 单个会话文件最多读多少字节：会话记录不是日志全文，太大的只读尾段。 */
const MAX_FILE_BYTES = 8 * 1024 * 1024;
/** 最多扫多少个会话文件（新的优先）。 */
const MAX_FILES = 300;

function emptyTotals(): UsageTotals {
  return { requests: 0, input: 0, output: 0, tokens: 0, cost: 0 };
}

function add(totals: UsageTotals, entry: UsageEntry): void {
  totals.requests += 1;
  totals.input += entry.input;
  totals.output += entry.output;
  totals.tokens += entry.input + entry.output;
  totals.cost += entry.cost;
}

/** 读一个会话文件里的用量记录；坏行跳过（记录是追加写的，断电会留半截）。 */
export function usageOfTranscript(file: string): UsageEntry[] {
  const entries: UsageEntry[] = [];
  let text: string;
  try {
    // 从磁盘直接读尾部：会话记录可达几十 MB，整份同步读会把主线程卡住。
    const size = statSync(file).size;
    const start = Math.max(0, size - MAX_FILE_BYTES);
    const buffer = Buffer.alloc(size - start);
    const handle = openSync(file, 'r');
    try {
      readSync(handle, buffer, 0, buffer.length, start);
    } finally {
      closeSync(handle);
    }
    text = buffer.toString('utf8');
    // 起点多半落在半行上：丢掉第一行，别把它当成坏行放过（数字会少一截）。
    if (start > 0) text = text.slice(text.indexOf('\n') + 1);
  } catch {
    return entries;
  }
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let entry: unknown;
    try {
      entry = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const message = (entry as { message?: Record<string, unknown> } | null)?.message;
    if (!message || message.role !== 'assistant') continue;
    const usage = message.usage as
      | {
          input?: number;
          output?: number;
          cacheRead?: number;
          cacheWrite?: number;
          cost?: { total?: number; totalFromProvider?: boolean };
        }
      | undefined;
    if (!usage) continue;
    const stamp = Date.parse(String(message.timestamp ?? ''));
    entries.push({
      ts: Number.isFinite(stamp) ? stamp : 0,
      model: String(message.model ?? ''),
      provider: String(message.provider ?? ''),
      input: usage.input ?? 0,
      output: usage.output ?? 0,
      cacheRead: usage.cacheRead ?? 0,
      cacheWrite: usage.cacheWrite ?? 0,
      cost: usage.cost?.total ?? 0,
      costFromProvider: usage.cost?.totalFromProvider === true,
    });
  }
  return entries;
}

/** 本机当天的起点（本地时区）。 */
function startOfToday(now: number): number {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** 汇总：今天、累计与按模型。 */
export function summarizeUsage(
  entries: UsageEntry[],
  now = Date.now(),
  files = 0,
  truncated = false,
): UsageSummary {
  const today = emptyTotals();
  const total = emptyTotals();
  const models = new Map<string, UsageModelRow>();
  const since = startOfToday(now);
  for (const entry of entries) {
    add(total, entry);
    if (entry.ts >= since) add(today, entry);
    const key = entry.model + '@' + entry.provider;
    const row = models.get(key) ?? {
      ...emptyTotals(),
      model: entry.model,
      provider: entry.provider,
    };
    add(row, entry);
    models.set(key, row);
  }
  return {
    today,
    total,
    byModel: [...models.values()].sort((a, b) => b.tokens - a.tokens),
    records: entries.length,
    files,
    emptyReason: entries.length ? null : '还没有可统计的模型回复记录。',
    truncated,
  };
}

/** 扫会话目录里的用量记录。 */
export function scanUsage(dir: string): UsageSummary {
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith('.jsonl'));
  } catch {
    return summarizeUsage([], Date.now(), 0, false);
  }
  const withSize = names.map((name) => {
    const file = join(dir, name);
    let mtime = 0;
    try {
      mtime = statSync(file).mtimeMs;
    } catch {
      // 扫到一半被删了：跳过。
    }
    return { file, mtime };
  });
  withSize.sort((a, b) => b.mtime - a.mtime);
  const picked = withSize.slice(0, MAX_FILES);
  const entries = picked.flatMap((item) => usageOfTranscript(item.file));
  return summarizeUsage(entries, Date.now(), picked.length, withSize.length > MAX_FILES);
}
