// @vitest-environment jsdom
// 会话重命名：行内改名后走 session:update，列表重读回来，标题显示成新名字。
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ChatSessionSummary, TiAgentApi } from '../../shared/api';
import { SessionRow } from './SessionRow';
import { useSessions } from '../sessions/store';

let container: HTMLDivElement;
let root: Root;
/** 主进程侧的会话标题：改成功后 list 把它读回来，镜像才拿得到新标题。 */
let serverTitle = '旧标题';
const update = vi.fn(async (_id: string, patch: { title?: string }) => {
  if (patch.title !== undefined) serverTitle = patch.title;
});

const summary = (): ChatSessionSummary => ({
  id: 's-1',
  title: serverTitle,
  updatedAt: '2026-01-02T00:00:00.000Z',
  projectId: null,
});

/** 侧栏行：标题来自会话镜像（useSessions），重命名后镜像刷新，行上跟着变。 */
function Nav() {
  const sessions = useSessions((state) => state.lists['general'] ?? []);
  return (
    <>
      {sessions.map((session) => (
        <SessionRow key={session.id} session={session} onOpen={() => {}} />
      ))}
    </>
  );
}

/** 弹窗经 Portal 挂在 document.body 上，不在 container 里。 */
function dialogButton(text: string): HTMLButtonElement {
  const element = [
    ...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
  ].find((item) => item.textContent?.trim() === text);
  if (!element) throw new Error(`Missing dialog button: ${text}`);
  return element;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  serverTitle = '旧标题';
  update.mockClear();
  window.tiAgent = {
    session: {
      list: async () => [summary()],
      update,
    },
  } as unknown as TiAgentApi;
  useSessions.setState({ lists: {}, chats: {} });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete window.tiAgent;
  vi.unstubAllGlobals();
});

it('重命名后会话标题显示为新名字', async () => {
  await act(async () => {
    await useSessions.getState().refresh(null);
    root.render(<Nav />);
  });
  expect(container.textContent).toContain('旧标题');

  await act(async () =>
    container.querySelector<HTMLButtonElement>('[aria-label="重命名 旧标题"]')!.click(),
  );
  const input = document.querySelector<HTMLInputElement>('input[aria-label="新标题"]')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, '新标题');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => dialogButton('保存').click());

  expect(update).toHaveBeenCalledWith('s-1', { title: '新标题' });
  expect(container.textContent).toContain('新标题');
  expect(container.textContent).not.toContain('旧标题');
});

it('标题为空时不保存，原标题留着', async () => {
  await act(async () => {
    await useSessions.getState().refresh(null);
    root.render(<Nav />);
  });
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[aria-label="重命名 旧标题"]')!.click(),
  );
  const input = document.querySelector<HTMLInputElement>('input[aria-label="新标题"]')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, '   ');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => dialogButton('保存').click());

  expect(update).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('标题不能为空');
  expect(serverTitle).toBe('旧标题');
});
