/**
 * 语音输入的共享契约：录音 → 转写 → （润色）→ 文字。
 *
 * 两条转写路径：服务商（OpenAI 兼容的转写接口，质量好、音频出机器）与
 * Windows 自带识别（本地离线、质量一般）。服务商优先，失败自动退回。
 *
 * 润色这一步借鉴 OpenLess（github.com/Open-Less/openless，AGPL-3.0）的思路：
 * 转写出来的口语先由模型整理成能直接用的文字（只做清理，不替你作答）。
 * 只借设计思路，没有复制它的代码 —— 许可不兼容（AGPL 对闭源分发不友好）。
 */

/** 用的哪个引擎转的。 */
export type VoiceEngine = 'provider' | 'windows';

/** 润色模式：转写之后要不要把口语整理成文字，以及整理成什么样。 */
export type VoicePolishMode = 'off' | 'light' | 'prompt' | 'formal';

export const VOICE_POLISH_MODES: readonly {
  id: VoicePolishMode;
  label: string;
  description: string;
  /** 给模型的下指令：这一档要把口语整理成什么样。 */
  instruction: string;
}[] = [
  {
    id: 'off',
    label: '关闭',
    description: '转写出来是什么就是什么，不做处理。',
    instruction: '保持原样，不要改动任何内容。',
  },
  {
    id: 'light',
    label: '轻度',
    description: '去口头语、补标点、顺手改明显的错别字。',
    instruction:
      '把下面这段口语整理成通顺的书面文字：去掉口头语与重复，补上标点，改掉明显的错别字。保持原意，不要增删信息。',
  },
  {
    id: 'prompt',
    label: '提示词',
    description: '把口语整理成一段带上下文与约束的提示词，能直接贴给模型。',
    instruction:
      '把下面这段口语整理成一段可以直接交给 AI 的提示词：补出上下文与约束，整理成清楚的诉求与要求。不要回答它，只输出整理后的提示词。',
  },
  {
    id: 'formal',
    label: '正式',
    description: '整理成正式书面语，适合邮件、报告这类场合。',
    instruction:
      '把下面这段口语整理成正式的书面表达（邮件、报告口吻）：句子完整、用词正式，不增删信息。',
  },
];

/** 语音输入的润色设置（模式 + 自定义风格 + 词典热词）。 */
export interface VoicePolishSettings {
  mode: VoicePolishMode;
  /** 自定义风格提示词：追加在模式指令之后，描述你想要的语气与格式。 */
  style: string;
  /** 词典热词：一行一个专有名词，转写与润色都拿它当提示。 */
  dictionary: string;
}

export interface VoiceTranscription {
  /** 转出来的文字（润色开启时是润色后的）。 */
  text: string;
  /** 用的哪个引擎。 */
  engine: VoiceEngine;
  /** 引擎不给力时的说明（给用户看，别让他以为听错了）。 */
  note?: string;
  /** 文字是否经过润色（转写原文为 false）。 */
  polished?: boolean;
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
