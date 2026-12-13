/**
 * 崩溃时的紧急保存：把流式中的回复按节拍写到本机。
 *
 * Pi 的助手消息在 message_end 才落盘（SessionManager.appendMessage），中途崩溃
 * 这一段就没了 —— 用户看到的是「模型没回话」。这里每隔一秒把已生成的文本写到
 * `<userData>/recovery/<会话 id>.txt`，下次启动把它捡回来。
 *
 * 一轮正常结束就把这份草稿删掉：只有真的没跑完的那一轮才留。
 */
import { app } from 'electron';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { logMainError } from '../main-log';

const WRITE_INTERVAL_MS = 1000;

/** 写失败只记一次日志：节拍一秒一次，不节流会把 main-error.log 刷满。 */
let recoveryFailureLogged = false;
const lastWrite = new Map<string, number>();

function directory(): string {
  return join(app.getPath('userData'), 'recovery');
}

function fileOf(sessionId: string): string {
  return join(directory(), `${sessionId}.txt`);
}

/** 记录一段流式文本（按节拍写，不是每个增量都落盘）。 */
export function saveRecovery(sessionId: string, text: string): void {
  if (!text.trim()) return;
  const now = Date.now();
  if (now - (lastWrite.get(sessionId) ?? 0) < WRITE_INTERVAL_MS) return;
  lastWrite.set(sessionId, now);
  try {
    mkdirSync(directory(), { recursive: true });
    writeFileSync(fileOf(sessionId), text, 'utf8');
  } catch (error) {
    // 写不进去不影响这一轮的执行，但要留痕：这份草稿是崩溃时唯一能把回复捡回来的东西。
    // 节拍是一秒一次，所以同一进程只记第一次，别把日志刷满。
    if (!recoveryFailureLogged) {
      recoveryFailureLogged = true;
      logMainError('[recovery] 崩溃草稿写入失败（后续同类失败不再重复记录）', error);
    }
  }
}

/** 这一轮正常结束：草稿不留。 */
export function clearRecovery(sessionId: string): void {
  lastWrite.delete(sessionId);
  try {
    rmSync(fileOf(sessionId), { force: true });
  } catch {
    // 删不掉就留着：下次启动会把它当成没跑完的一轮。
  }
}

/**
 * 启动时捡回上次没写完的回复：会话 id → 文本。
 *
 * 文件先不删：用户还没打开这个会话就再崩一次，文字还在。
 * 真正投影出去时（session.ts 的快照）才清掉。
 */
export function takeRecoveredTexts(): Map<string, string> {
  const found = new Map<string, string>();
  try {
    const dir = directory();
    if (!existsSync(dir)) return found;
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.txt')) continue;
      const sessionId = name.slice(0, -'.txt'.length);
      try {
        const text = readFileSync(join(dir, name), 'utf8');
        if (text.trim()) found.set(sessionId, text);
      } catch {
        // 读不出来就当没有。
      }
    }
  } catch {
    return found;
  }
  return found;
}
