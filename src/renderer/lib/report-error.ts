/**
 * 渲染层错误出口：把未捕获异常、未处理的 Promise 拒绝与 ErrorBoundary 捕获到的错误
 * 送到主进程，落进 `main-error.log`。此前这三条路在打包后的 GUI 里全部静默。
 *
 * 渲染层自己也要节流：跨进程一跳不便宜，而一次渲染抖动能让同一种错成串触发。
 */
import {
  RENDERER_ERROR_MAX_MESSAGE,
  RENDERER_ERROR_MAX_STACK,
  type RendererErrorKind,
} from '../../shared/report';

/** 同一个键最多三十秒报一次。 */
export const REPORT_DEDUPE_MS = 30_000;
const MAX_KEYS = 100;
const seen = new Map<string, number>();

function textOf(value: unknown): string {
  // 拒绝里带 undefined 是常见的（reject() 不带理由）：别把 "undefined" 当消息写进日志。
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function stackOf(value: unknown): string | undefined {
  if (value instanceof Error && typeof value.stack === 'string') return value.stack;
  return undefined;
}

/** 组装上报载荷：截断到上限，避免一次大对象把 IPC 与日志一起撑爆。 */
export function buildReport(
  kind: RendererErrorKind,
  value: unknown,
  componentStack?: string,
): { kind: RendererErrorKind; message: string; stack?: string; componentStack?: string } {
  // 占位用 ASCII：这条只进日志，不是界面文案（i18n 棘轮把渲染层的任何中文字面量都算进去）。
  const message = textOf(value).slice(0, RENDERER_ERROR_MAX_MESSAGE) || '(no message)';
  const stack = stackOf(value)?.slice(0, RENDERER_ERROR_MAX_STACK);
  return {
    kind,
    message,
    ...(stack ? { stack } : {}),
    ...(componentStack
      ? { componentStack: componentStack.slice(0, RENDERER_ERROR_MAX_STACK) }
      : {}),
  };
}

/**
 * 上报一条渲染层错误。拿不到主进程通道（浏览器里预览、测试环境）时什么都不做。
 *
 * 返回是否真的发出去了 —— 测试与排查都用得上。
 */
export function reportRendererError(
  kind: RendererErrorKind,
  value: unknown,
  componentStack?: string,
  now = Date.now(),
): boolean {
  const report = buildReport(kind, value, componentStack);
  const key = `${report.kind}:${report.message.slice(0, 120)}`;
  const last = seen.get(key);
  if (last !== undefined && now - last < REPORT_DEDUPE_MS) return false;
  if (seen.size >= MAX_KEYS) seen.clear();
  seen.set(key, now);
  const api = window.tiAgent?.report;
  if (!api) return false;
  // 上报本身失败就算了：这条路径不能再抛，否则就成了新的错误源。
  void api.rendererError(report).catch(() => {});
  return true;
}

/** 已挂过的目标：同一目标重复调用是幂等的（HMR / 测试重复安装）。 */
const installed = new WeakSet<EventTarget>();

export function installErrorReporting(target: EventTarget = window): void {
  if (installed.has(target)) return;
  installed.add(target);
  target.addEventListener('error', (event) => {
    const detail = (event as ErrorEvent).error ?? (event as ErrorEvent).message;
    reportRendererError('error', detail);
  });
  target.addEventListener('unhandledrejection', (event) => {
    reportRendererError('rejection', (event as PromiseRejectionEvent).reason);
  });
}
