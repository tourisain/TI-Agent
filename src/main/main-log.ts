/**
 * 主进程的兜底日志：打包后的 GUI 进程没有控制台，只写 console 等于把现场丢掉。
 *
 * 两个来源共用一份文件（`userData/main-error.log`）：
 * 1. 未捕获异常与未处理的 Promise 拒绝（出口处兜住）；
 * 2. 那些「尽力而为」的 catch —— 写审计、写缓存、写恢复文件失败时，操作本身可以继续，
 *    但失败必须留痕，否则用户看到的是「东西不见了」而不是「写失败了」。
 *
 * 日志超过 1 MB 就重开头：它给人看现场，不是账本。
 */
import { app } from 'electron';
import { appendFileSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const MAX_BYTES = 1024 * 1024;

/** 写一条现场。label 用「[main] 未捕获异常」这种带方括号的短标签。 */
export function logMainError(label: string, error: unknown): void {
  console.error(label, error);
  try {
    const file = join(app.getPath('userData'), 'main-error.log');
    const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
    const text = `[${new Date().toISOString()}] ${label}\n${detail}\n\n`;
    if (existsSync(file) && statSync(file).size > MAX_BYTES) writeFileSync(file, text);
    else appendFileSync(file, text);
  } catch {
    // 记日志本身失败就算了：这是兜底路径，不能再抛。
  }
}
