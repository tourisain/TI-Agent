/**
 * 终端输出的两道上限：单块与回放缓冲。
 *
 * 为什么要限单块：一次 `cat` 一个大文件，pty 会吐几十 MB 的字符串。
 * 原样塞进 IPC 与 JSON 序列化，内存峰值和传输量都跟着翻倍；
 * 而终端里真正能看、能滚回去的也只有最后那一截。
 */

/** 单次 data 事件最多往渲染端送这么多字符；超出只留尾部并标明截断。 */
export const TERMINAL_CHUNK_MAX = 256 * 1024;
/** 重挂载回放缓冲的上限（原先就是 1 MB）。 */
export const TERMINAL_BUFFER_MAX = 1024 * 1024;

/** 只留尾部 limit 个字符；没超就原样返回（不制造多余字符串）。 */
export function clipTail(text: string, limit: number): string {
  return text.length > limit ? text.slice(text.length - limit) : text;
}

/**
 * 单块输出：超过上限时保留尾部，并在前面加一行说明（让用户知道中间被省掉了）。
 * 说明行本身也算在上限里，最终长度不会超过 limit。
 */
export function clipChunk(text: string, limit = TERMINAL_CHUNK_MAX): string {
  if (limit <= 0) return '';
  if (text.length <= limit) return text;
  const notice = `…（输出过长，省略前面 ${text.length - limit} 个字符）` + String.fromCharCode(10);
  // 上限小到连说明行都放不下：只能纯截尾，长度必须守住上限。
  if (notice.length >= limit) return clipTail(text, limit);
  return notice + clipTail(text, limit - notice.length);
}

/** 把新输出接到回放缓冲尾部，整体不超过上限。 */
export function appendBuffer(current: string, chunk: string, limit = TERMINAL_BUFFER_MAX): string {
  // 先裁单块：避免 (1 MB 缓冲 + 50 MB 新块) 这样的瞬时峰值。
  return clipTail(current + clipChunk(chunk, limit), limit);
}
