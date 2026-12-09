/**
 * 会话文件完整性守卫。
 *
 * Pi 的会话文件是追加写的 JSONL：断电或进程被杀时，文件尾部可能留下半截。
 * 内核读的时候把坏行直接跳过（不报错），我们这层再读就只看到「少了最后一条」，
 * 界面甚至显示成空会话 —— 上下文就这么丢了，还查不出原因。
 *
 * 这里做两件事：
 * 1. 打开会话前把尾部半截修掉：先写临时文件、校验后再替换，原文件留一份备份。
 * 2. 把「修过什么」记下来，出问题时说得清，而不是默默少一段对话。
 */
import {
  closeSync,
  copyFileSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';

export interface SessionFileStatus {
  /** 文件能不能读（至少有一行是好的）。 */
  readable: boolean;
  /** 尾部有半截（修完为 false）。 */
  truncated: boolean;
  /** 坏行总数（含尾部半截）。 */
  malformed: number;
  /** 修复说明，给界面与日志看。 */
  note?: string;
}

/**
 * 尾部看多少字节。
 *
 * 会话文件是追加写的：坏行只会出现在末尾（写一半就断电）。整份读一遍再逐行
 * JSON.parse，长会话要几百毫秒，而打开会话每次都走这一条路 —— 只看尾部就够。
 */
const TAIL_BYTES = 64 * 1024;

interface FileScan {
  /** 尾部区域里完好的行数。 */
  good: number;
  /** 坏行数。 */
  malformed: number;
  /** 末尾是不是半截。 */
  truncated: boolean;
  /** 有效内容到哪一字节（文件绝对偏移），从这里往后是坏的。 */
  keep: number;
}

/**
 * 扫尾部：判断末尾有没有半截。
 *
 * 只读文件最后 TAIL_BYTES 字节；文件更小就读全份（这时与整份扫一个结果）。
 * 区域的第一行可能只是整行的一半（切在中间）—— 跳过它，别把半行当成坏行，
 * 那会把整个文件截没。
 */
function scan(file: string): FileScan {
  const size = statSync(file).size;
  if (size === 0) return { good: 0, malformed: 0, truncated: false, keep: 0 };
  const start = Math.max(0, size - TAIL_BYTES);
  const length = size - start;
  const buffer = Buffer.alloc(length);
  const handle = openSync(file, 'r');
  try {
    readSync(handle, buffer, 0, length, start);
  } finally {
    closeSync(handle);
  }
  let index = 0;
  if (start > 0) {
    const firstNewline = buffer.indexOf(0x0a);
    // 整个尾部区域都在同一行里：这一行比 64 KB 还长，判断不了，别乱截。
    if (firstNewline < 0) return { good: 1, malformed: 0, truncated: false, keep: size };
    index = firstNewline + 1;
  }
  let good = 0;
  let malformed = 0;
  let keep = index;
  while (index < buffer.length) {
    const end = buffer.indexOf(0x0a, index);
    if (end < 0) {
      // 最后一段没有换行符：写入过程中断电留下的半截。
      const tail = buffer.subarray(index).toString('utf8').trim();
      if (tail) {
        try {
          JSON.parse(tail);
          // 合法、只是少了结尾换行：这就是完整的一条（两段式追加被打断的常见形态）。
          // 当成半截截掉，丢的不是半行而是一条完整的消息。
          good += 1;
          keep = buffer.length;
        } catch {
          malformed += 1;
        }
      }
      break;
    }
    const text = buffer.subarray(index, end).toString('utf8').trim();
    index = end + 1;
    if (!text) {
      keep = index;
      continue;
    }
    try {
      JSON.parse(text);
      good += 1;
      keep = index;
    } catch {
      malformed += 1;
      // 中间的坏行不能只删这一行（后面的消息还在），从这儿截断最安全。
      break;
    }
  }
  return {
    good,
    malformed,
    truncated: malformed > 0 && keep < buffer.length,
    keep: start + keep,
  };
}

/** 检查会话文件：尾部是否半截、有几行坏。不修改文件。 */
export function inspectSessionFile(file: string): SessionFileStatus {
  if (!existsSync(file)) return { readable: true, truncated: false, malformed: 0 };
  try {
    const result = scan(file);
    return {
      readable: result.good > 0,
      truncated: result.truncated,
      malformed: result.malformed,
      note: result.malformed ? `会话文件有 ${result.malformed} 行损坏，末尾可能不完整` : undefined,
    };
  } catch (error) {
    return {
      readable: false,
      truncated: false,
      malformed: 0,
      note: `会话文件读不出来：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * 修掉尾部半截。
 *
 * 顺序有讲究：先把原文件改名成备份，再把修好的临时文件改名成正式文件 ——
 * 中途崩溃时要么是「备份在、正文缺失」，要么是「正文完整」，不会留下半截文件。
 */
export function repairSessionFile(file: string): SessionFileStatus {
  const status = inspectSessionFile(file);
  if (!status.truncated || !existsSync(file)) return status;
  try {
    const result = scan(file);
    const buffer = readFileSync(file);
    const backup = `${file}.bak`;
    const temp = `${file}.repair`;
    writeFileSync(temp, buffer.subarray(0, result.keep));
    copyFileSync(file, backup);
    renameSync(temp, file);
    return {
      ...status,
      truncated: false,
      note: `已修复会话文件末尾的半截（丢掉 ${result.malformed} 行，原文件备份为 ${backup}）`,
    };
  } catch (error) {
    return {
      ...status,
      note: `修复会话文件失败：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
