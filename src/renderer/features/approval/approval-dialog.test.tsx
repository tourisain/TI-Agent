// @vitest-environment jsdom
// 授权确认弹窗：AI 要动手时主进程推一条请求过来，用户点头才放行；
// 关掉弹窗（Esc / 遮罩）按拒绝回话，卸载时未回话的请求也一律拒绝 —— 主进程不能一直等。
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ApprovalRequest } from '../../../shared/permissions';
import { ApprovalDialog } from './ApprovalDialog';

let container: HTMLDivElement;
let root: Root;
let listeners: Set<(request: ApprovalRequest) => void>;
let respond: ReturnType<typeof vi.fn>;

function request(patch: Partial<ApprovalRequest> = {}): ApprovalRequest {
  return {
    id: 'a-1',
    sessionId: 's-1',
    kind: 'bash',
    summary: '安装依赖',
    target: 'npm install left-pad',
    ...patch,
  };
}

/** 弹窗经 Portal 挂在 document.body 上，不在 container 里。 */
function dialog(): HTMLElement {
  const element = document.body.querySelector<HTMLElement>('[role="dialog"]');
  if (!element) throw new Error('授权弹窗未出现');
  return element;
}

function dialogButton(text: string): HTMLButtonElement {
  const element = [...dialog().querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.textContent?.trim() === text,
  );
  if (!element) throw new Error(`Missing dialog button: ${text}`);
  return element;
}

async function render() {
  await act(async () => {
    root.render(<ApprovalDialog />);
  });
}

async function arrive(item: ApprovalRequest) {
  await act(async () => {
    for (const listener of listeners) listener(item);
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  listeners = new Set();
  respond = vi.fn(async () => true);
  window.tiAgent = {
    session: {
      onApprovalRequest: (listener: (request: ApprovalRequest) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      respondApproval: respond,
    },
  } as unknown as NonNullable<typeof window.tiAgent>;
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete window.tiAgent;
  vi.unstubAllGlobals();
});

it('收到请求才弹窗，展示命令全文', async () => {
  await render();
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();

  await arrive(request({ target: 'npm install left-pad --save-dev' }));
  expect(dialog().textContent).toContain('AI 要执行一条命令');
  expect(dialog().textContent).toContain('npm install left-pad --save-dev');
  expect(respond).not.toHaveBeenCalled();
});

it('写文件按类型给标题', async () => {
  await render();
  await arrive(request({ kind: 'write', target: 'E:/repo/notes.md' }));
  expect(dialog().textContent).toContain('AI 要写入一个文件');
  expect(dialog().textContent).toContain('E:/repo/notes.md');
});

it('点「允许一次」回话同意', async () => {
  await render();
  await arrive(request());
  await act(async () => dialogButton('允许一次').click());
  expect(respond).toHaveBeenCalledExactlyOnceWith('a-1', true);
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
});

it('点「拒绝」回话拒绝', async () => {
  await render();
  await arrive(request());
  await act(async () => dialogButton('拒绝').click());
  expect(respond).toHaveBeenCalledExactlyOnceWith('a-1', false);
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
});

it('按 Esc 关掉弹窗按拒绝回话', async () => {
  await render();
  await arrive(request());
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(respond).toHaveBeenCalledExactlyOnceWith('a-1', false);
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
});

it('多个请求排队：一次只弹一个，回完才轮到下一个', async () => {
  await render();
  await arrive(request({ id: 'a-1', target: '第一条' }));
  await arrive(request({ id: 'a-2', target: '第二条' }));
  expect(dialog().textContent).toContain('第一条');
  expect(dialog().textContent).not.toContain('第二条');

  await act(async () => dialogButton('允许一次').click());
  expect(respond).toHaveBeenCalledExactlyOnceWith('a-1', true);
  expect(dialog().textContent).toContain('第二条');

  await act(async () => dialogButton('拒绝').click());
  expect(respond).toHaveBeenCalledTimes(2);
  expect(respond).toHaveBeenLastCalledWith('a-2', false);
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
});

it('卸载时取消订阅，剩下没回话的请求按拒绝回话', async () => {
  await render();
  await arrive(request({ id: 'a-1' }));
  expect(listeners.size).toBe(1);

  await act(async () => {
    root.render(null);
  });
  expect(listeners.size).toBe(0);
  expect(respond).toHaveBeenCalledExactlyOnceWith('a-1', false);
});
