/**
 * 语音输入的共享契约：录音 → 转写 → 文字。
 *
 * 两条转写路径：服务商（OpenAI 兼容的转写接口，质量好、音频出机器）与
 * Windows 自带识别（本地离线、质量一般）。服务商优先，失败自动退回。
 */

/** 用的哪个引擎转的。 */
export type VoiceEngine = 'provider' | 'windows';

export interface VoiceTranscription {
  /** 转出来的文字。 */
  text: string;
  /** 用的哪个引擎。 */
  engine: VoiceEngine;
  /** 引擎不给力时的说明（给用户看，别让��以为听错了）。 */
  note?: string;
}

export interface VoiceApi {
  /**
   * 转写一段录音。
   *
   * @param sessionId 用哪个会话的服务商来转写（会话没选模型时用第一个可用的）。
   * @param audio 16 kHz 单声道 WAV 的字节。
   */
  transcribe(sessionId: string, audio: ArrayBuffer): Promise<VoiceTranscription>;
}
