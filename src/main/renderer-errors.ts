/**
 * 渲染层错误的上报口：把 ErrorBoundary、window.onerror、unhandledrejection 三条路
 * 汇到主进程，落进与主进程同一个 `main-error.log`。
 *
 * 为什么要有：打包后的 GUI 进程没有控制台，渲染层的异常此前完全静默；用户看到的是
 * 「点了没反应」，开发侧拿不到任何现场。
 *
 * 节流是必须的：一次渲染抖动能让 unhandledrejection 成串触发，几千条同样的错会把
 * 日志刷满、把真正有用的现场挤掉。
 */
import { ipcMain } from 'electron';
import { z } from 'zod';
import { checkWorkspaceSender } from './ipc';
import { logMainError } from './main-log';
import {
  RENDERER_ERROR_MAX_MESSAGE,
  RENDERER_ERROR_MAX_STACK,
  type RendererErrorReport,
} from '../shared/report';

/** 同一种错最多一分钟落一次。 */
export const RENDERER_ERROR_THROTTLE_MS = 60_000;
/** 节流表最多记这么多键：它自己不能变成泄漏源。 */
const MAX_KEYS = 200;

const reportSchema = z.object({
  kind: z.enum(['error', 'rejection', 'boundary']),
  message: z.string().min(1).max(RENDERER_ERROR_MAX_MESSAGE),
  stack: z.string().max(RENDERER_ERROR_MAX_STACK).optional(),
  componentStack: z.string().max(RENDERER_ERROR_MAX_STACK).optional(),
});

const seen = new Map<string, number>();

/** 节流键：种类 + 消息前 120 字（同一行代码的同一种错算一条）。 */
export function rendererErrorKey(report: RendererErrorReport): string {
  return `${report.kind}:${report.message.slice(0, 120)}`;
}

/**
 * 验收入一条上报：校验形状与长度，节流后写盘。返回是否真的记了。
 *
 * `now` 可注入，测试不必等一分钟。
 */
export function acceptRendererError(input: unknown, now = Date.now()): boolean {
  const parsed = reportSchema.safeParse(input);
  if (!parsed.success) return false;
  const report = parsed.data;
  const key = rendererErrorKey(report);
  const last = seen.get(key);
  if (last !== undefined && now - last < RENDERER_ERROR_THROTTLE_MS) return false;
  if (seen.size >= MAX_KEYS) seen.clear();
  seen.set(key, now);
  const detail = [report.message, report.stack, report.componentStack]
    .filter((part): part is string => Boolean(part))
    .join('\n');
  logMainError(`[renderer] ${report.kind}`, detail);
  return true;
}

export function registerRendererErrorIpc(): void {
  ipcMain.handle('app:report-error', (event, input: unknown) => {
    checkWorkspaceSender(event);
    return acceptRendererError(input);
  });
}
