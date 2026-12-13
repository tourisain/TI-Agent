// 渲染层错误的上报口：形状校验、长度截断与节流（一次渲染抖动能让同一种错成串触发）。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const logged: { label: string; detail: unknown }[] = [];
vi.mock('electron', () => ({ ipcMain: { handle: () => {} } }));
vi.mock('../main-log', () => ({
  logMainError: (label: string, detail: unknown) => {
    logged.push({ label, detail });
  },
}));
vi.mock('../ipc', () => ({ checkWorkspaceSender: () => {} }));

import { RENDERER_ERROR_THROTTLE_MS, acceptRendererError } from '../renderer-errors';

beforeEach(() => {
  logged.length = 0;
});

describe('渲染层错误的上报口', () => {
  it('合法上报落一条现场，带上堆栈', () => {
    expect(
      acceptRendererError({
        kind: 'boundary',
        message: 'Cannot read properties of undefined',
        stack: 'Error: ...\n    at App',
        componentStack: '  in App',
      }),
    ).toBe(true);
    expect(logged).toHaveLength(1);
    expect(logged[0]!.label).toBe('[renderer] boundary');
    expect(String(logged[0]!.detail)).toContain('Cannot read properties of undefined');
    expect(String(logged[0]!.detail)).toContain('in App');
  });

  it('形状不对或超长的一律不落盘（渲染层可能被注入内容影响）', () => {
    expect(acceptRendererError({ kind: 'nope', message: 'x' })).toBe(false);
    expect(acceptRendererError({ kind: 'error' })).toBe(false);
    expect(acceptRendererError({ kind: 'error', message: 'x'.repeat(5000) })).toBe(false);
    expect(acceptRendererError('not an object')).toBe(false);
    expect(logged).toHaveLength(0);
  });

  it('同一种错一分钟内只落一次，过了节流窗口再落', () => {
    const report = { kind: 'rejection', message: 'Failed to fetch' };
    const start = 1_000_000;
    expect(acceptRendererError(report, start)).toBe(true);
    expect(acceptRendererError(report, start + 1000)).toBe(false);
    expect(acceptRendererError(report, start + RENDERER_ERROR_THROTTLE_MS + 1)).toBe(true);
    expect(logged).toHaveLength(2);
  });

  it('不同种类的同名错各记一条', () => {
    const start = 2_000_000;
    expect(acceptRendererError({ kind: 'error', message: 'boom' }, start)).toBe(true);
    expect(acceptRendererError({ kind: 'rejection', message: 'boom' }, start)).toBe(true);
    expect(logged).toHaveLength(2);
  });
});
