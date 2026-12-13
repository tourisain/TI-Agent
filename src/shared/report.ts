/**
 * 渲染层错误上报的跨进程契约（主进程、preload、渲染层共用一份）。
 *
 * 作用：打包后的 GUI 没有控制台，渲染层的异常此前完全静默 —— ErrorBoundary 只
 * console.error，也没有 window.onerror / unhandledrejection 监听。用户看到的只是
 * 「点了没反应」，我们拿不到任何现场。这里把三条路都汇到主进程的 main-error.log。
 */
export type RendererErrorKind = 'error' | 'rejection' | 'boundary';

export interface RendererErrorReport {
  kind: RendererErrorKind;
  /** 错误消息（已截断）。 */
  message: string;
  stack?: string;
  /** React 的组件栈（只有 ErrorBoundary 有）。 */
  componentStack?: string;
}

/** 载荷上限：日志是给人看现场的，不是完整转储。 */
export const RENDERER_ERROR_MAX_MESSAGE = 2000;
export const RENDERER_ERROR_MAX_STACK = 8000;

export interface ReportApi {
  /** 上报一条渲染层错误；主进程按「同一种错一分钟一次」节流后落盘。 */
  rendererError: (report: RendererErrorReport) => Promise<boolean>;
}
