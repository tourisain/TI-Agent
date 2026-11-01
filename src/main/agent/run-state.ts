/**
 * 运行状态落盘：崩溃后知道「上次哪一轮没跑完」。
 *
 * 一轮开始时在本机写一个标记文件，一轮结束时删掉。进程被强杀、断电或崩了时文件留在原地，
 * 下次启动据此知道哪些会话断在半路 —— 用户看到的就不是「这段对话凭空没了」。
 *
 * 为什么不用数据库加一列：数据库格式一变，老用户的数据目录就打不开了（当前版本直接拒绝
 * 打开格式不同的库）。标记文件不碰数据库，删掉就回到原样。
 */
import { app } from 'electron';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** 标记目录：每个会话一个文件，文件名就是会话 id。 */
function directory(): string {
  return join(app.getPath('userData'), 'runs');
}

/** 一轮开始：写下标记。先写临时文件再改名：写到一半被杀不会留下半个标记。 */
export function markRunStarted(sessionId: string): void {
  try {
    mkdirSync(directory(), { recursive: true });
    const file = join(directory(), `${sessionId}.json`);
    const temp = `${file}.tmp`;
    writeFileSync(temp, JSON.stringify({ sessionId, startedAt: Date.now() }));
    renameSync(temp, file);
  } catch {
    // 写不进去不影响这一轮的执行，只是下次启动认不出它被中断过。
  }
}

/** 一轮结束（不管成功、失败还是用户停止）：删掉标记。 */
export function markRunFinished(sessionId: string): void {
  try {
    rmSync(join(directory(), `${sessionId}.json`), { force: true });
  } catch {
    // 删不掉就留着：下次启动会当成中断，再开一轮时被覆盖。
  }
}

/**
 * 启动时收走上次留下的标记：返回被中断的会话 id。
 *
 * 收走即从磁盘删除 —— 同一件事只提醒一次，之后由内存里的名单负责。
 */
export function takeInterruptedSessions(): string[] {
  try {
    const dir = directory();
    if (!existsSync(dir)) return [];
    const ids = readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .map((name) => name.slice(0, -'.json'.length));
    for (const id of ids) rmSync(join(dir, `${id}.json`), { force: true });
    return ids;
  } catch {
    return [];
  }
}
