// 语音输入的桥：把录音送到主进程转写。
import type { VoiceApi, VoiceTranscription } from '../shared/voice';
import { invoke } from './lib';

export const voice = {
  transcribe: (sessionId: string, audio: ArrayBuffer) =>
    invoke('voice:transcribe', sessionId, audio) as Promise<VoiceTranscription>,
} satisfies VoiceApi;
