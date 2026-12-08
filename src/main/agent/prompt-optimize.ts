/**
 * 提示词优化：把用户随手写的一句话，改写成更清楚、更可执行的请求。
 *
 * 用当前会话正在用的那家模型（用户没在会话里选模型就用第一个启用的供应商），
 * 一次调用、一段文本。优化结果只是填回输入框 —— 发不发仍然由用户决定。
 */
import { ipcMain } from 'electron';
import { z } from 'zod';
import { isLoopbackUrl } from '../../shared/llm';
import { getDatabase } from '../database';
import { loadLlmConfig } from '../credentials';
import { checkWorkspaceSender } from '../ipc';
import { offlineMode } from './offline';

const SYSTEM_PROMPT = [
  '你是一个提示词编辑器：把用户的需求改写成更清楚、更具体、可直接执行的请求。',
  '只输出改写后的提示词本身，不要解释、不要加引号、不要客套。',
  '保留用户原本的语言与意图；信息不足时补上必要的前提（目标、范围、验收标准），不要替他编造事实。',
].join('');

const TIMEOUT_MS = 30_000;

interface Target {
  baseUrl: string;
  apiKey: string;
  model: string;
}

/** 当前会话用的模型；会话没选模型就用第一个启用的供应商。 */
function targetModel(sessionId: string | null): Target | null {
  const providers = loadLlmConfig().providers.filter((provider) => provider.enabled);
  if (sessionId) {
    const row = getDatabase()
      .prepare('SELECT provider_id, model FROM sessions WHERE id=?')
      .get(sessionId) as { provider_id: string | null; model: string | null } | undefined;
    const provider = providers.find((item) => item.id === row?.provider_id);
    if (provider && row?.model)
      return { baseUrl: provider.baseUrl, apiKey: provider.apiKey, model: row.model };
  }
  const provider = providers[0];
  const model = provider?.models[0];
  return provider && model ? { baseUrl: provider.baseUrl, apiKey: provider.apiKey, model } : null;
}

/** 改写一段提示词；没有可用模型就如实说，不编。 */
export async function optimizePrompt(sessionId: string | null, text: string): Promise<string> {
  const source = text.trim();
  if (!source) throw new Error('先写点要优化的话');
  const target = targetModel(sessionId);
  if (!target) throw new Error('还没有可用的模型服务，先在设置里配一个');
  if (offlineMode() && !isLoopbackUrl(target.baseUrl))
    throw new Error('离线模式下只能用本机模型优化提示词');
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (target.apiKey) headers.authorization = `Bearer ${target.apiKey}`;
  const response = await fetch(`${target.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: target.model,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: source },
      ],
      temperature: 0.3,
      max_tokens: 800,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`模型服务返回 ${response.status}`);
  const body = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  const result = body.choices?.[0]?.message?.content?.trim();
  if (!result) throw new Error('模型没有返回改写结果，再试一次');
  return result;
}

/** 注册 prompt:* 通道（不在模块顶层注册：别的模块 import 这个文件时不该有副作用）。 */
export function registerPromptIpc(): void {
  ipcMain.handle('prompt:optimize', async (event, sessionId, text) => {
    checkWorkspaceSender(event);
    const input = z
      .object({ sessionId: z.string().nullable(), text: z.string().max(20_000) })
      .parse({
        sessionId: sessionId ?? null,
        text: String(text ?? ''),
      });
    return { text: await optimizePrompt(input.sessionId, input.text) };
  });
}
