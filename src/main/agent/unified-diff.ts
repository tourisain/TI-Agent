/**
 * 统一 diff（unified diff）的解析与套用：纯函数，不碰磁盘。
 *
 * 为什么要有它：内核的 edit 工具要求 oldText 在文件里逐字唯一，
 * 改一处也要把那一整段原文发回来；空白差一个字符就整次失败，
 * 模型只能重读文件再猜。补丁式编辑只发改动的那几行（带几行上下文），
 * 发得少，也不必为了对齐反复重读。
 */

export interface DiffHunk {
  /** 原文件里的起始行（1 起）。 */
  start: number;
  /** 原文件里这一段占的行数（补丁头里写的）。 */
  count: number;
  /** 新文件里这一段占的行数（补丁头里写的）。 */
  newCount: number;
  /** 旧行：上下文（' '）与删除（'-'）。 */
  before: string[];
  /** 新行：上下文（' '）与新增（'+'）。 */
  after: string[];
}

/** 补丁头：`@@ -起始行,行数 +起始行,行数 @@`。 */
const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/**
 * 解析统一 diff 里的所有 @@ 段（一个文件的多段）。
 *
 * 文件头（--- / +++ / diff --git）与说明行跳过；行尾的「\ No newline」标记跳过；
 * 空的行按空上下文行处理（不少工具就这么写）。
 *
 * 每段的行数（补丁头里的两个数）用来收尾：够数就结束这一段，
 * 后面多出来的空行不算内容 —— 模型给的行数常常不准，但准的场合收得干净。
 */
export function parseUnifiedDiff(diff: string): DiffHunk[] {
  const raw = diff.split('\n');
  // 结尾那个换行不是内容：留着就多出一行空上下文。
  if (raw.length > 1 && raw.at(-1) === '') raw.pop();
  const hunks: DiffHunk[] = [];
  let current: DiffHunk | null = null;
  for (const line of raw) {
    const text = line.endsWith('\r') ? line.slice(0, -1) : line;
    const header = HUNK_HEADER.exec(text);
    if (header) {
      current = {
        start: Number(header[1]),
        count: Number(header[2] ?? '1'),
        newCount: Number(header[4] ?? '1'),
        before: [],
        after: [],
      };
      hunks.push(current);
      continue;
    }
    if (!current) continue;
    if (text.startsWith('--- ') || text.startsWith('diff ')) {
      current = null;
      continue;
    }
    if (text.startsWith('\\')) continue;
    if (text === '') {
      // 空行：上下文（很多工具不写前导空格）。
      current.before.push('');
      current.after.push('');
    } else {
      const marker = text[0];
      const body = text.slice(1);
      if (marker === ' ') {
        current.before.push(body);
        current.after.push(body);
      } else if (marker === '-') current.before.push(body);
      else if (marker === '+') current.after.push(body);
    }
    if (current.before.length >= current.count && current.after.length >= current.newCount)
      current = null;
  }
  return hunks;
}

/** 附近找一找：模型算的行号可能差几行。 */
const NEARBY = 40;

/** 这一段该贴在哪：先按补丁说的行号，再往附近找。 */
function findHunk(lines: string[], hunk: DiffHunk): number {
  const expected = hunk.before;
  const target = hunk.start - 1;
  if (expected.length === 0) return Math.min(Math.max(target, 0), lines.length);
  if (matchesAt(lines, expected, target)) return target;
  for (let offset = 1; offset <= NEARBY; offset += 1) {
    if (matchesAt(lines, expected, target - offset)) return target - offset;
    if (matchesAt(lines, expected, target + offset)) return target + offset;
  }
  return -1;
}

function matchesAt(lines: string[], expected: string[], at: number): boolean {
  if (at < 0 || at + expected.length > lines.length) return false;
  return expected.every((line, index) => lines[at + index] === line);
}

/**
 * 把补丁套到文件内容上。
 *
 * 对不上就说清对不上的位置：模型据此先 read 那一段再重发，
 * 而不是反复贴同一个补丁。
 */
export function applyUnifiedDiff(
  content: string,
  hunks: DiffHunk[],
): { ok: true; content: string } | { ok: false; error: string } {
  // Windows 的换行：比对时统一成 LF，落盘时还原（不然每行都差一个 \r）。
  const crlf = content.includes('\r\n');
  const lines = (crlf ? content.replace(/\r\n/g, '\n') : content).split('\n');
  const out: string[] = [];
  let cursor = 0;
  for (const hunk of hunks) {
    const at = findHunk(lines, hunk);
    if (at < 0) {
      return {
        ok: false,
        error:
          `第 ${hunk.start} 行附近对不上：补丁里的上下文与文件不一致。` +
          '先 read 一下那一段，再按现在的内容重发补丁。',
      };
    }
    out.push(...lines.slice(cursor, at));
    out.push(...hunk.after);
    cursor = at + hunk.before.length;
  }
  out.push(...lines.slice(cursor));
  const patched = out.join('\n');
  return { ok: true, content: crlf ? patched.replace(/\n/g, '\r\n') : patched };
}
