/**
 * 语音转写：服务商优先，不支持时自动退回 Windows 自带识别。
 *
 * 服务商那条路是 OpenAI 兼容的转写接口（POST {base}/audio/transcriptions）：
 * 识别质量好，代价是音频要发给服务商。Windows 自带识别本地离线、零依赖，
 * 但质量一般 —— 两条路互补：服务商能用就用，不能用就退回，用户的��一个字也不丢。
 */
import { ipcMain } from 'electron';
import { getDatabase } from '../database';
import { checkWorkspaceSender } from '../ipc';
import { savedVoiceModel } from '../settings/prefs';
import type { StoredLlmProvider } from '../credentials';
import type { VoiceTranscription } from '../../shared/voice';
import { usableLlmProviders } from './providers';
import { windowsRecognize } from './windows-asr';

const TRANSCRIBE_TIMEOUT_MS = 60_000;

/** 转写接口的地址候选：服务商地址带不带 /v1 都有可能。 */
function transcribeEndpoints(baseUrl: string): string[] {
  const base = baseUrl.replace(/\/+$/, '');
  if (/\/v\d+$/.test(base)) return [`${base}/audio/transcriptions`];
  return [`${base}/v1/audio/transcriptions`, `${base}/audio/transcriptions`];
}

/** 会话当前的服务商；会话没选模型就用第一个可用的。 */
function providerFor(sessionId: string): StoredLlmProvider | null {
  const providers = usableLlmProviders();
  if (providers.length === 0) return null;
  const row = getDatabase()
    .prepare('SELECT provider_id FROM sessions WHERE id=?')
    .get(sessionId) as { provider_id: string | null } | undefined;
  const id = row?.provider_id;
  return providers.find((provider) => provider.id === id) ?? providers[0] ?? null;
}

/** 服务商转写：multipart 上传 WAV。 */
async function providerTranscribe(
  provider: StoredLlmProvider,
  audio: ArrayBuffer,
): Promise<string> {
  const form = new FormData();
  form.append('file', new Blob([audio], { type: 'audio/wav' }), 'voice.wav');
  form.append('model', savedVoiceModel());
  let lastError = '未知错误';
  for (const endpoint of transcribeEndpoints(provider.baseUrl)) {
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${provider.apiKey}` },
        body: form,
        signal: AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS),
      });
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      continue;
    }
    if (!response.ok) {
      lastError = `HTTP ${response.status}`;
      // 401/403 是密钥问题，换个地址也一样错：直接报出去。
      if (response.status === 401 || response.status === 403) break;
      continue;
    }
    const payload = (await response.json()) as { text?: unknown };
    if (typeof payload.text !== 'string') throw new Error('返回里没有 text 字段');
    return payload.text;
  }
  throw new Error(lastError);
}

/** 转写一段录音。服务商失败时退回 Windows 自带识别，并把退回原因告诉用户。 */
export async function transcribeVoice(
  sessionId: string,
  audio: ArrayBuffer,
): Promise<VoiceTranscription> {
  const provider = providerFor(sessionId);
  if (provider) {
    try {
      const text = await providerTranscribe(provider, audio);
      if (text.trim()) return { text: text.trim(), engine: 'provider' };
      const fallback = await windowsRecognize(audio);
      if (fallback.text)
        return {
          text: fallback.text,
          engine: 'windows',
          note: '服务商没认出内容，改用 Windows 自带识别。',
        };
      return { text: '', engine: 'provider', note: '没有认出任何内容。' };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const fallback = await windowsRecognize(audio);
      if (fallback.text)
        return {
          text: fallback.text,
          engine: 'windows',
          note: `服务商转写失败（${reason}），改用 Windows 自带识别。`,
        };
      throw new Error(
        `服务商转写失败（${reason}）；Windows 自带识别也没认出内容（${fallback.error ?? '无结果'}）。`,
      );
    }
  }
  const fallback = await windowsRecognize(audio);
  if (fallback.text) return { text: fallback.text, engine: 'windows' };
  throw new Error(
    fallback.error ?? '没有可用的语音识别（未配置服务商，Windows 自带识别也没认出内容）。',
  );
}

/** 语音输入的 IPC。 */
export function registerVoiceIpc(): void {
  ipcMain.handle('voice:transcribe', (event, sessionId: unknown, audio: unknown) => {
    // 只有应用自己的窗口能让人转写（录音会发出去）。
    checkWorkspaceSender(event);
    return transcribeVoice(String(sessionId), audio as ArrayBuffer);
  });
}
