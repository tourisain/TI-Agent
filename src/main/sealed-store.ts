/**
 * 加密的键值存储：能力密钥（搜索服务的 API Key、MCP 的 env）不进 SQLite。
 *
 * 与模型服务商配置同一套：safeStorage 加密后写文件，写盘先写临时文件再原子替换。
 * 存储根由调用方传入（与 notes.ts 同一套做法），文件名只认固定几个 —— 不接受外部输入。
 */
import { app, safeStorage } from 'electron';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

/** 允许的存储名：只认这几个。 */
export const SEALED_NAMES = ['web-search', 'mcp-servers', 'devices'] as const;
export type SealedName = (typeof SEALED_NAMES)[number];

function pathOf(root: string, name: SealedName): string {
  return join(root, `${name}.bin`);
}

/** 写一份加密 JSON；同名文件整体替换。 */
export function saveSealedJson(root: string, name: SealedName, value: unknown): void {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('当前系统不支持凭据加密存储');
  const path = pathOf(root, name);
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    mkdirSync(root, { recursive: true });
    writeFileSync(temporary, safeStorage.encryptString(JSON.stringify(value)));
    renameSync(temporary, path);
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

/** 读一份加密 JSON；没有就是 null，解不开就报错（不静默当没有）。 */
export function loadSealedJson<T>(root: string, name: SealedName): T | null {
  const path = pathOf(root, name);
  if (!existsSync(path)) return null;
  if (!safeStorage.isEncryptionAvailable()) throw new Error('当前系统不支持凭据解密');
  try {
    return JSON.parse(safeStorage.decryptString(readFileSync(path))) as T;
  } catch (cause) {
    throw new Error(`本机无法解密「${name}」配置，请在设置中重新配置。`, { cause });
  }
}

export function removeSealedJson(root: string, name: SealedName): void {
  rmSync(pathOf(root, name), { force: true });
}

/** 加密存储的根：与应用数据同目录（与模型服务商配置放一起）。 */
export function sealedRoot(): string {
  return app.getPath('userData');
}
