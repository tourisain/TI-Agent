// 提示词优化的跨进程契约。
export interface PromptOptimizeResult {
  /** 改写后的提示词；调用方只是填回输入框，发不发由用户决定。 */
  text: string;
}

export interface PromptApi {
  /** 把一段随手写的话改写成更清楚、可执行的请求。 */
  optimize(sessionId: string | null, text: string): Promise<PromptOptimizeResult>;
}
