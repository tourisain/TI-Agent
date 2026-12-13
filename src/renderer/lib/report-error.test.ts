// @vitest-environment jsdom
// 渲染层的错误出口：截断、去重、没有主进程通道时不抛。
import { beforeEach, describe, expect, it } from 'vitest';
import {
  REPORT_DEDUPE_MS,
  buildReport,
  installErrorReporting,
  reportRendererError,
} from './report-error';

const sent: unknown[] = [];

beforeEach(() => {
  sent.length = 0;
  (window as unknown as { tiAgent?: unknown }).tiAgent = {
    report: {
      rendererError: (report: unknown) => {
        sent.push(report);
        return Promise.resolve(true);
      },
    },
  };
});

describe('渲染层错误出口', () => {
  it('长消息与堆栈都截断到上限', () => {
    const error = new Error('x'.repeat(5000));
    const report = buildReport('error', error);
    expect(report.message.length).toBeLessThanOrEqual(2000);
    expect((report.stack ?? '').length).toBeLessThanOrEqual(8000);
  });

  it('非 Error 的值也能读成一句话，不至于上报空内容', () => {
    expect(buildReport('rejection', { code: 500 }).message).toContain('500');
    expect(buildReport('rejection', undefined).message).toBe('(no message)');
  });

  it('同一个键在窗口期内只发一次', () => {
    const start = 1_000;
    expect(reportRendererError('error', new Error('boom'), undefined, start)).toBe(true);
    expect(reportRendererError('error', new Error('boom'), undefined, start + 100)).toBe(false);
    expect(sent).toHaveLength(1);
    expect(
      reportRendererError('error', new Error('boom'), undefined, start + REPORT_DEDUPE_MS + 1),
    ).toBe(true);
    expect(sent).toHaveLength(2);
  });

  it('组件栈一起带上（ErrorBoundary 才有）', () => {
    reportRendererError('boundary', new Error('render failed'), '  in TabGroup', 5_000);
    expect(sent[0]).toMatchObject({ kind: 'boundary', componentStack: '  in TabGroup' });
  });

  it('拿不到主进程通道时不上报也不抛（浏览器预览、测试环境）', () => {
    (window as unknown as { tiAgent?: unknown }).tiAgent = undefined;
    expect(reportRendererError('error', new Error('no bridge'))).toBe(false);
  });

  it('挂上监听后，未捕获异常与 Promise 拒绝都会送上主进程', () => {
    const target = new EventTarget();
    installErrorReporting(target);
    target.dispatchEvent(
      new ErrorEvent('error', { message: 'global boom', error: new Error('global boom') }),
    );
    const rejection = new Event('unhandledrejection') as Event & { reason: unknown };
    rejection.reason = new Error('promise boom');
    target.dispatchEvent(rejection);
    expect(sent.map((item) => (item as { kind: string }).kind)).toEqual(['error', 'rejection']);
    // 同一目标重复安装不再重复挂监听。
    installErrorReporting(target);
  });
});
