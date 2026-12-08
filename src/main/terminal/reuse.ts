/**
 * 终端复用的规则：Windows 上每开一个 PTY 都是一个新窗口，能复用就别新开。
 *
 * 空闲判定只能近似：PTY 里没有可靠的提示符解析，只能按「一段时间没有动静」算。
 * 正在跑、但安静了很久的命令因此可能被当成空闲 —— 这条捷径省下的窗口比它带来的
 * 误判更值钱，真出问题（命令跑在别的目录）时改目录那条命令会立刻暴露出来。
 */

/** 多久没有动静算空闲（毫秒）。 */
export const IDLE_MS = 2_000;

/** 参与复用判断的会话。 */
export interface ReusableSession {
  id: string;
  /** shell 当前的目录。 */
  cwd: string;
  /** 最后一次有动静（输出或输入）的时刻。 */
  lastActivity: number;
  /** 进程是否已经结束（结束了的会话不能复用）。 */
  exitCode: number | null;
}

/** 这个会话现在算空闲吗：活着，且一段时间没有动静（shell 停在提示符上）。 */
export function isIdle(session: ReusableSession, now: number): boolean {
  return session.exitCode === null && now - session.lastActivity >= IDLE_MS;
}

/**
 * 选一个能复用的会话：目录已经对着的最优先，其次是最近动过的那个。
 * 没有空闲的就返回 null（要新开一个）。
 */
export function pickReusable(
  sessions: ReusableSession[],
  cwd: string,
  now: number,
): ReusableSession | null {
  const idle = sessions.filter((session) => isIdle(session, now));
  if (!idle.length) return null;
  const sameCwd = idle.filter((session) => session.cwd === cwd);
  const pool = sameCwd.length ? sameCwd : idle;
  return pool.reduce((best, session) =>
    session.lastActivity > best.lastActivity ? session : best,
  );
}

/** 换目录要发给 shell 的命令：目录相同就什么都不发。 */
export function changeDirectoryCommand(cwd: string, target: string): string {
  if (cwd === target) return '';
  return `cd -- ${quote(target)}\n`;
}

/** 单引号包住路径：路径里有空格、分号、& 也不会被 shell 拆开。 */
function quote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}
