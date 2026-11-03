/**
 * 录音与转写：麦克风 → 16 kHz 单声道 WAV → 主进程转写 → 文字。
 *
 * 采样用 ScriptProcessorNode 直接拿 PCM：省掉「先录成 webm 再解码回 PCM」这一圈，
 * 也免掉各浏览器对 webm/opus 解码的差异。麦克风不接扬声器（接一个增益为 0 的节点），
 * 否则用户会听见自己的声音在回放。
 */
import type { VoiceTranscription } from '../../../shared/voice';

/** 转写用的采样率：Windows 自带识别与各家转写接口都吃 16 kHz 单声道。 */
const TARGET_RATE = 16000;

export interface VoiceSession {
  /** 停录并转写，返回转写结果。 */
  stop(): Promise<VoiceTranscription>;
  /** 放弃这次录音（不转写）。 */
  cancel(): void;
}

/** 把各段 PCM 拼成一条。 */
function merge(chunks: Float32Array[]): Float32Array {
  let length = 0;
  for (const chunk of chunks) length += chunk.length;
  const merged = new Float32Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

/** PCM 采样 → 16 kHz 单声道 16 位 WAV。 */
export function encodeWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const ratio = sampleRate / TARGET_RATE;
  const count = Math.max(1, Math.floor(samples.length / ratio));
  const pcm = new Int16Array(count);
  for (let index = 0; index < count; index += 1) {
    const value = samples[Math.floor(index * ratio)] ?? 0;
    pcm[index] = Math.max(-32768, Math.min(32767, Math.round(value * 32767)));
  }
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);
  const writeText = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1)
      view.setUint8(offset + index, text.charCodeAt(index));
  };
  writeText(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  // fmt 块：PCM、单声道、16 kHz、16 位。
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, TARGET_RATE, true);
  // 字节率 = 采样率 × 每采样字节数。
  view.setUint32(28, TARGET_RATE * 2, true);
  // 块对齐与位深。
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, pcm.length * 2, true);
  for (let index = 0; index < pcm.length; index += 1)
    view.setInt16(44 + index * 2, pcm[index] ?? 0, true);
  return buffer;
}

/** 开始录音。麦克风权限被拒时在这里抛错。 */
export async function startVoice(sessionId: string): Promise<VoiceSession> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const context = new AudioContext();
  const source = context.createMediaStreamSource(stream);
  const processor = context.createScriptProcessor(4096, 1, 1);
  const silent = context.createGain();
  silent.gain.value = 0;
  const chunks: Float32Array[] = [];
  processor.onaudioprocess = (event) => {
    chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
  };
  source.connect(processor);
  processor.connect(silent);
  silent.connect(context.destination);
  const sampleRate = context.sampleRate;

  const release = () => {
    processor.onaudioprocess = null;
    processor.disconnect();
    source.disconnect();
    silent.disconnect();
    for (const track of stream.getTracks()) track.stop();
    void context.close();
  };

  return {
    async stop() {
      const wav = encodeWav(merge(chunks), sampleRate);
      release();
      if (!window.tiAgent) throw new Error('语音转写不可用。');
      return window.tiAgent.voice.transcribe(sessionId, wav);
    },
    cancel() {
      release();
    },
  };
}
