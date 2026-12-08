/**
 * 上下文压缩与超限自愈：压缩进度、空回复重试、超长工具输出。
 *
 * 为什么放一起：三者都是「这一轮发给模型的上下文出了问题」——压缩是它的正常形态，
 * 空回复与超长请求是它的两种坏形态。判定与文案都在这里，主进程只负责接线。
 *
 * 文案分工：进度提示带结构（种类 + 数字），界面文案由渲染层按 t() 拼；
 * 这里只产出「给模型看」的话（转存指针）与「给用户看的诊断」（错误原因）。
 */
import type { CompactionProgressView } from '../../shared/session';

export type { CompactionProgressView };

/** 压缩进度的阶段：开始 → 若干进展 → 结束。 */
export type CompactionPhase = 'start' | 'progress' | 'end';

/** 压缩进度事件。 */
export interface CompactionProgressEvent {
  phase: CompactionPhase;
  /** 当前提示；结束时没有（提示消失）。 */
  view: CompactionProgressView | undefined;
}

/**
 * 压缩进度上报器：同一时刻只有一行提示，压缩结束即消失。
 *
 * 为什么管顺序：提示是覆盖式的。结束之后再发一条进展，已经消失的提示会又冒出来；
 * 而「压缩中」之后再报一次「开始」也没有意义。
 */
export class CompactionProgressReporter {
  private phase: CompactionPhase | null = null;
  private current: CompactionProgressView | undefined;

  constructor(private readonly emit: (event: CompactionProgressEvent) => void) {}

  /** 当前提示（随快照下发给界面）。 */
  get view(): CompactionProgressView | undefined {
    return this.current;
  }

  /** 压缩开始。 */
  start(): void {
    if (this.phase === 'start' || this.phase === 'progress') return;
    this.phase = 'start';
    this.current = { kind: 'compacting' };
    this.emit({ phase: 'start', view: this.current });
  }

  /** 压缩中的进展：已转存过长的工具输出。 */
  spilled(count: number): void {
    this.progress({ kind: 'spilled', count });
  }

  /** 正在重建上下文（第 attempt/max 次）。 */
  rebuilding(attempt: number, max: number): void {
    this.progress({ kind: 'rebuilding', attempt, max });
  }

  /** 压缩结束：提示消失。 */
  end(): void {
    if (this.phase === null || this.phase === 'end') return;
    this.phase = 'end';
    this.current = undefined;
    this.emit({ phase: 'end', view: undefined });
  }

  private progress(view: CompactionProgressView): void {
    if (this.phase === 'end') return;
    this.phase = 'progress';
    this.current = view;
    this.emit({ phase: 'progress', view });
  }
}

/** 空回复：这一轮没有正文，也没有工具调用（只有思考不算 —— 用户什么都没看到）。 */
export function isEmptyAssistantReply(
  message: { content?: unknown; stopReason?: string } | undefined,
): boolean {
  // 没有回复 ≠ 空回复：扩展命令可能一条消息都不发。
  if (!message) return false;
  // 失败与中止是另一种问题，交给各自的路径处理。
  if (message.stopReason === 'error' || message.stopReason === 'aborted') return false;
  const content = message.content;
  if (!Array.isArray(content)) return false;
  const blocks = content as { type?: string; text?: string }[];
  return !blocks.some(
    (block) => (block.type === 'text' && Boolean(block.text?.trim())) || block.type === 'toolCall',
  );
}

/** 空回复最多重试几次（不含首次那一次）。 */
export const EMPTY_REPLY_MAX_RETRIES = 2;

/** 压缩救不回来时，重建（裁工具输出 / 压到最小）最多做几次。 */
export const OVERFLOW_MAX_REBUILD_ATTEMPTS = 2;

/** 两次重试之间的等待：短到不像卡住，又不至于立刻再打同一个端点。 */
export const EMPTY_REPLY_RETRY_DELAY_MS = 200;

/** 报错文案像不像「上下文超了」：各家措辞不同，尽量多认几种。 */
const OVERFLOW_PATTERNS = [
  /context length/i,
  /context_length/i,
  /maximum context/i,
  /too many tokens/i,
  /prompt is too long/i,
  /reduce the length/i,
  /input length/i,
  /上下文超/i,
  /超过.{0,6}上限/,
];

/**
 * 这次请求是不是超了上下文上限。
 *
 * 看两处：报错文案，以及用量是否已经贴着上限 —— 有些网关只回一句「请求失败」，
 * 但用量已经到顶了，这时按超限处理比原样报错有用。
 */
export function isContextOverflowError(message: string, percent: number | null): boolean {
  if (OVERFLOW_PATTERNS.some((pattern) => pattern.test(message))) return true;
  return percent !== null && percent >= 99;
}

/** 单条工具输出超过窗口的这个比例，就算「大到会撑爆上下文」。 */
const OVERSIZED_TOOL_RATIO = 0.02;
/** 小窗口也按这个字符数兜着（免得小窗口会话一条短输出就被转存）。 */
const OVERSIZED_TOOL_MIN_CHARS = 8_000;
/** 一个 token 约几个字符：粗算窗口能装多少字符。 */
const CHARS_PER_TOKEN = 4;

/** 多大的工具输出算太大（按窗口折算）。 */
export function oversizedToolChars(contextWindow: number): number {
  return Math.max(
    OVERSIZED_TOOL_MIN_CHARS,
    Math.floor(contextWindow * CHARS_PER_TOKEN * OVERSIZED_TOOL_RATIO),
  );
}

export function isOversizedToolOutput(chars: number, contextWindow: number): boolean {
  return chars >= oversizedToolChars(contextWindow);
}

/**
 * 转存后的指针：模型看到的一行。
 *
 * 存进索引了就让模型用 search_output 找回；没存进去（索引库坏了）时说 recall_history，
 * 别骗模型说存了。
 */
export function spillPointerText(tool: string, chars: number, stored: boolean): string {
  const hint = stored
    ? '原文已存本机索引，用 search_output 按关键字找回'
    : '用 recall_history 从完整会话记录里找回';
  return `[工具输出转存] ${tool} 的输出过大（原 ${chars} 字符）已转存到本机；${hint}。`;
}

/**
 * 超限诊断：说清超在哪、当前用量与上限各是多少、有哪些出路。
 *
 * 出路要写全：只说「失败了」，用户没法自己动手。
 */
export function overflowDiagnosticText(input: {
  /** 第几轮对话。 */
  round: number;
  /** 已经重建过几次。 */
  rebuilds: number;
  /** 当前用量（token）；刚压缩完还拿不到时为 null。 */
  tokens: number | null;
  /** 上下文上限（token）。 */
  limit: number;
  /** 最大的一份工具输出。 */
  biggest: { tool: string; chars: number } | null;
}): string {
  const usage =
    input.tokens === null
      ? `上限 ${input.limit} tokens（当前用量未知）`
      : `当前 ${input.tokens} / ${input.limit} tokens`;
  const biggest = input.biggest
    ? `，最大的一份工具输出是 ${input.biggest.tool}（${input.biggest.chars} 字符）`
    : '';
  return (
    `上下文超出上限（第 ${input.round} 轮请求，已重建 ${input.rebuilds} 次仍失败）：${usage}${biggest}。` +
    '出路：① 压缩上下文 ② 裁掉过长的工具输出（原文存本机索引，用 search_output 找回）③ 换一个上下文更长的模型。'
  );
}
