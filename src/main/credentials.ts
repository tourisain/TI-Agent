import { app, safeStorage } from 'electron';
import { basename, join } from 'node:path';
import {
  copyFileSync,
  readFileSync,
  renameSync,
  writeFileSync,
  unlinkSync,
  existsSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';

export class CredentialDecryptionError extends Error {
  constructor(path: string, cause: unknown) {
    const label =
      (
        {
          'llm-providers.bin': '模型服务配置',
          'decision-model.bin': '判断模型密钥',
        } as Record<string, string>
      )[basename(path)] ?? '凭据';
    super(`本机无法解密${label}，请在设置中重新配置。原加密文件仍保留，重新保存时会自动备份。`, {
      cause,
    });
    this.name = 'CredentialDecryptionError';
  }
}

// 加密完成后原子替换；无法解密的旧文件先备份，不因重新配置而丢失恢复机会。
function writeSealed(path: string, plaintext: string): void {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('当前系统不支持凭据加密存储');
  const sealed = safeStorage.encryptString(plaintext);
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    if (existsSync(path)) {
      try {
        safeStorage.decryptString(readFileSync(path));
      } catch {
        copyFileSync(path, `${path}.unreadable-${randomUUID()}.bak`);
      }
    }
    writeFileSync(temporary, sealed);
    renameSync(temporary, path);
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

function readSealed(path: string): string | null {
  if (!existsSync(path)) return null;
  if (!safeStorage.isEncryptionAvailable()) throw new Error('当前系统不支持凭据解密');
  const sealed = readFileSync(path);
  try {
    return safeStorage.decryptString(sealed);
  } catch (cause) {
    throw new CredentialDecryptionError(path, cause);
  }
}

/** 主进程持久化的 LLM 提供商配置实例；apiKey 只存在这里，不进 renderer 或 SQLite。 */
export interface StoredLlmProvider {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  models: string[];
  modelConfigs?: Record<string, import('../shared/llm').LlmModelSettings>;
  presetId: string | null;
  /** 停用的提供商不进入会话的模型候选；用它的会话保留选择，但不能发送。 */
  enabled: boolean;
  /** 端点认 Anthropic 风格 cache_control 缓存断点（默认关）。 */
  cacheControl?: boolean;
}

export interface StoredLlmConfig {
  providers: StoredLlmProvider[];
}

function llmConfigPath(): string {
  return join(app.getPath('userData'), 'llm-providers.bin');
}

function validProvider(value: unknown): value is StoredLlmProvider {
  if (typeof value !== 'object' || value === null) return false;
  const provider = value as Partial<StoredLlmProvider>;
  return (
    typeof provider.id === 'string' &&
    typeof provider.name === 'string' &&
    typeof provider.baseUrl === 'string' &&
    typeof provider.apiKey === 'string' &&
    Array.isArray(provider.models) &&
    provider.models.every((model) => typeof model === 'string') &&
    typeof provider.enabled === 'boolean'
  );
}

export function saveLlmConfig(config: StoredLlmConfig): void {
  writeSealed(llmConfigPath(), JSON.stringify(config));
}

export function loadLlmConfig(): StoredLlmConfig {
  const payload = readSealed(llmConfigPath());
  if (payload === null) return { providers: [] };
  return parseLlmConfig(payload);
}

function decisionSecretPath(): string {
  return join(app.getPath('userData'), 'decision-model.bin');
}

/**
 * 判断模型的 API Key：加密存本机文件。
 *
 * 不进 SQLite、不回渲染层 —— 密钥只在设置页提交那一刻经过界面。
 */
export function loadDecisionApiKey(): string {
  const payload = readSealed(decisionSecretPath());
  if (!payload) return '';
  try {
    const parsed = JSON.parse(payload) as { apiKey?: unknown };
    return typeof parsed.apiKey === 'string' ? parsed.apiKey : '';
  } catch {
    return '';
  }
}

export function saveDecisionApiKey(apiKey: string): void {
  const value = apiKey.trim();
  if (!value) {
    try {
      unlinkSync(decisionSecretPath());
    } catch {
      // 本来就没有密钥文件：清除是幂等的。
    }
    return;
  }
  writeSealed(decisionSecretPath(), JSON.stringify({ apiKey: value }));
}

function parseLlmConfig(payload: string): StoredLlmConfig {
  const parsed = JSON.parse(payload) as Partial<StoredLlmConfig>;
  const providers = Array.isArray(parsed.providers) ? parsed.providers.filter(validProvider) : [];
  return {
    providers: providers.map((provider) => ({
      ...provider,
      presetId: typeof provider.presetId === 'string' ? provider.presetId : null,
      cacheControl: provider.cacheControl === true,
    })),
  };
}
