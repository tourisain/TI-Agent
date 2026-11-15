/**
 * 语音转写与润色：服务商优先，不支持时自动退回 Windows 自带识别。
 *
 * 服务商那条路是 OpenAI 兼容的转写接口（POST {base}/audio/transcriptions）：
 * 识别质量好，代价是音频要发给服务商。Windows 自带识别本地离线、零依赖，
 * 但质量一般 —— 两条路互补：服务商能用就用，不能用就退回，用户的一个字也不丢。
 *
 * 润色（把口语整理成能用的文字）借鉴 OpenLess 的思路：转写完成后把文字交给模型
 * 整理一遍，模型只做清理不替你作答；润色失败就用原文，附一句说明。
 */
import { ipcMain } from 'electron';
import { getDatabase } from '../database';
import { checkWorkspaceSender } from '../ipc';
import {
  savedVoiceDictionary,
  savedVoiceEndpoint,
  savedVoiceModel,
  savedVoicePolishMode,
  savedVoiceStyle,
} from '../settings/prefs';
import type { StoredLlmProvider } from '../credentials';
import { authTokenFor } from '../../shared/llm';
import type { VoicePolishMode, VoiceTranscription } from '../../shared/voice';
import { VOICE_POLISH_MODES } from '../../shared/voice';
import { usableLlmProviders } from './providers';
import { assertLocalEndpoint } from './offline';
import { windowsRecognize } from './windows-asr';

const TRANSCRIBE_TIMEOUT_MS = 60_000;
const POLISH_TIMEOUT_MS = 60_000;

/**
 * 转写接口的地址候选。
 *
 * 前两个是 OpenAI 兼容的转写接口（服务商地址带不带 /v1 都有可能）；
 * 最后一个是 whisper.cpp 的 whisper-server 自带的 /inference —— 它不是 OpenAI 兼容的，
 * 但收同样的 multipart `file` 字段、也回 `{text}`，所以同一段代码能收它。
 */
function transcribeEndpoints(baseUrl: string): string[] {
  const base = baseUrl.replace(/\/+$/, '');
  if (/\/v\d+$/.test(base)) return [`${base}/audio/transcriptions`];
  return [`${base}/v1/audio/transcriptions`, `${base}/audio/transcriptions`, `${base}/inference`];
}

/** 对话接口的地址候选：润色走这里，形状与转写接口一样（OpenAI 兼容）。 */
function chatEndpoints(baseUrl: string): string[] {
  const base = baseUrl.replace(/\/+$/, '');
  if (/\/v\d+$/.test(base)) return [`${base}/chat/completions`];
  return [`${base}/v1/chat/completions`, `${base}/chat/completions`];
}

/** 会话当前的服务商与模型；会话没选就用第一个可用的。 */
function providerFor(
  sessionId: string,
): { provider: StoredLlmProvider; model: string | null } | null {
  const providers = usableLlmProviders();
  if (providers.length === 0) return null;
  const row = getDatabase()
    .prepare('SELECT provider_id, model FROM sessions WHERE id=?')
    .get(sessionId) as { provider_id: string | null; model: string | null } | undefined;
  const provider = providers.find((item) => item.id === row?.provider_id) ?? providers[0] ?? null;
  if (!provider) return null;
  const models = (provider as { models?: string[] }).models ?? [];
  return { provider, model: row?.model ?? models[0] ?? null };
}

/** 词典热词：一行一个，去掉空行。 */
export function dictionaryTerms(dictionary: string): string[] {
  return dictionary
    .split(/[\n,，、]/)
    .map((term) => term.trim())
    .filter(Boolean);
}

/** 润色用的系统提示词：模式指令 + 自定义风格 + 词典。 */
export function polishPrompt(mode: VoicePolishMode, style: string, dictionary: string): string {
  const instruction =
    VOICE_POLISH_MODES.find((item) => item.id === mode)?.instruction ??
    VOICE_POLISH_MODES[0]!.instruction;
  const parts = [instruction];
  const trimmedStyle = style.trim();
  if (trimmedStyle) parts.push(`额外要求：${trimmedStyle}`);
  const terms = dictionaryTerms(dictionary);
  if (terms.length > 0) parts.push(`专有名词（按此拼写）：${terms.join('、')}。`);
  parts.push('只输出整理后的文字本身，不要解释、不要回答问题、不要加前后缀。');
  return parts.join('\n');
}

/**
 * 转写一段录音：multipart 上传 WAV。
 *
 * 填了「转写服务地址」就只用它，且**不带鉴权头** —— 那是用户自己的本机 ASR，
 * 把聊天服务商的密钥发过去等于泄露。带词典热词先带热词问一次，被拒再问一次不带热词的。
 */
async function providerTranscribe(
  provider: StoredLlmProvider | null,
  audio: ArrayBuffer,
  terms: string[],
): Promise<string> {
  const dedicated = savedVoiceEndpoint();
  const target = dedicated
    ? { base: dedicated, headers: {} as Record<string, string> }
    : provider
      ? { base: provider.baseUrl, headers: { Authorization: `Bearer ${authTokenFor(provider)}` } }
      : null;
  if (!target) throw new Error('没有可用的转写服务地址');
  // 离线模式：音频不出本机 —— 云端地址一律不连，退回 Windows 自带识别。
  assertLocalEndpoint(target.base, '语音转写');
  let lastError = '未知错误';
  for (const endpoint of transcribeEndpoints(target.base)) {
    for (const useTerms of terms.length > 0 ? [true, false] : [false]) {
      const body = new FormData();
      body.append('file', new Blob([audio], { type: 'audio/wav' }), 'voice.wav');
      body.append('model', savedVoiceModel());
      if (useTerms && terms.length > 0) body.append('prompt', terms.join('、'));
      let response: Response;
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: target.headers,
          body,
          signal: AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS),
        });
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        continue;
      }
      if (!response.ok) {
        lastError = `HTTP ${response.status}`;
        // 401/403 是密钥问题，换个地址也一样错：直接报出去。
        if (response.status === 401 || response.status === 403) throw new Error(lastError);
        continue;
      }
      const payload = (await response.json()) as { text?: unknown };
      // 这个地址不认转写（回的不是 text）：换下一个候选，别在这里就判死。
      if (typeof payload.text !== 'string') {
        lastError = '返回里没有 text 字段';
        continue;
      }
      return payload.text;
    }
  }
  throw new Error(lastError);
}

/** 润色：把口语交给模型整理成能用的文字。 */
async function polishText(
  provider: StoredLlmProvider,
  model: string,
  raw: string,
  prompt: string,
): Promise<string> {
  let lastError = '未知错误';
  for (const endpoint of chatEndpoints(provider.baseUrl)) {
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authTokenFor(provider)}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: prompt },
            { role: 'user', content: raw },
          ],
          temperature: 0.3,
          stream: false,
        }),
        signal: AbortSignal.timeout(POLISH_TIMEOUT_MS),
      });
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      continue;
    }
    if (!response.ok) {
      lastError = `HTTP ${response.status}`;
      if (response.status === 401 || response.status === 403) break;
      continue;
    }
    const payload = (await response.json()) as {
      choices?: { message?: { content?: unknown } }[];
    };
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) throw new Error('返回里没有可用的文字');
    return content.trim();
  }
  throw new Error(lastError);
}

/** 转写一段录音（不含润色）。转写失败时退回 Windows 自带识别，并把退回原因告诉用户。 */
async function transcribeRaw(sessionId: string, audio: ArrayBuffer): Promise<VoiceTranscription> {
  const found = providerFor(sessionId);
  // 填了「转写服务地址」就能自己转写，不必先配一个聊天服务商。
  if (!found && !savedVoiceEndpoint()) {
    const fallback = await windowsRecognize(audio);
    if (fallback.text) return { text: fallback.text, engine: 'windows' };
    throw new Error(
      fallback.error ?? '没有可用的语音识别（未配置服务商，Windows 自带识别也没认出内容）。',
    );
  }
  try {
    const text = await providerTranscribe(
      found?.provider ?? null,
      audio,
      dictionaryTerms(savedVoiceDictionary()),
    );
    if (text.trim()) return { text: text.trim(), engine: 'provider' };
    const fallback = await windowsRecognize(audio);
    if (fallback.text)
      return {
        text: fallback.text,
        engine: 'windows',
        note: '转写服务没认出内容，改用 Windows 自带识别。',
      };
    return { text: '', engine: 'provider', note: '没有认出任何内容。' };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const fallback = await windowsRecognize(audio);
    if (fallback.text)
      return {
        text: fallback.text,
        engine: 'windows',
        note: `转写服务失败（${reason}），改用 Windows 自带识别。`,
      };
    throw new Error(
      `转写服务失败（${reason}）；Windows 自带识别也没认出内容（${fallback.error ?? '无结果'}）。`,
    );
  }
}

/** 转写一段录音，并按设置做润色。润色失败就用原文，附一句说明。 */
export async function transcribeVoice(
  sessionId: string,
  audio: ArrayBuffer,
): Promise<VoiceTranscription> {
  const raw = await transcribeRaw(sessionId, audio);
  const mode = savedVoicePolishMode();
  if (mode === 'off' || !raw.text) return raw;
  const found = providerFor(sessionId);
  if (!found?.model)
    return { ...raw, note: `${raw.note ? `${raw.note} ` : ''}没配置可用的模型，润色跳过。` };
  try {
    const polished = await polishText(
      found.provider,
      found.model,
      raw.text,
      polishPrompt(mode, savedVoiceStyle(), savedVoiceDictionary()),
    );
    return { ...raw, text: polished, polished: true };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ...raw, note: `${raw.note ? `${raw.note} ` : ''}润色失败（${reason}），用的是原文。` };
  }
}

/** 语音输入的 IPC。 */
export function registerVoiceIpc(): void {
  ipcMain.handle('voice:transcribe', (event, sessionId: unknown, audio: unknown) => {
    // 只有应用自己的窗口能让人转写（录音会发出去）。
    checkWorkspaceSender(event);
    return transcribeVoice(String(sessionId), audio as ArrayBuffer);
  });
}
