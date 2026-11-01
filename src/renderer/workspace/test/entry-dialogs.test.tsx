// @vitest-environment jsdom
// 新建项目弹窗的「导入已有文件夹」入口：调用主进程登记外部目录，成功后与新建项目
// 走同一套后续动作（刷新镜像、关弹窗、打开项目）；取消选择时什么都不发生。
// 「连接远程目录」入口把外层弹窗交给远程向导。
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TiAgentApi, WorkspaceEntry, WorkspaceState } from '../../../shared/api';
import { EntryDialogs, type EntryDialogRequest } from '../entry-dialogs';
import { useWorkspaceStore } from '../store';

let container: HTMLDivElement;
let root: Root;

const emptyState: WorkspaceState = { entries: [], directory: '/tmp/ti-agent' };

const external: WorkspaceEntry = {
  id: 'p-1',
  parentId: null,
  name: '我的代码',
  kind: 'project',
  path: 'D:/code/我的代码',
  updatedAt: '2026-10-08T00:00:00.000Z',
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  useWorkspaceStore.setState({ workspace: emptyState, loaded: true, error: null });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete window.tiAgent;
  vi.unstubAllGlobals();
});

/** 弹窗经 Portal 挂到 body，不在 container 子树里。 */
function dialogButton(text: string): HTMLButtonElement {
  const element = [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) =>
    item.textContent?.includes(text),
  );
  if (!element) throw new Error(`Missing button: ${text}`);
  return element;
}

async function render(request: EntryDialogRequest, callbacks: object = {}) {
  await act(async () =>
    root.render(<EntryDialogs onClose={() => {}} request={request} {...callbacks} />),
  );
}

it('imports an existing folder as a project and opens it', async () => {
  const importProjectFolder = vi.fn(async () => external);
  const getState = vi.fn(async () => ({ ...emptyState, entries: [external] }));
  window.tiAgent = { workspace: { importProjectFolder, getState } } as unknown as TiAgentApi;
  const onClose = vi.fn();
  const onOpenProject = vi.fn();
  await render({ action: 'project', id: null }, { onClose, onOpenProject });
  await act(async () => dialogButton('导入已有文件夹').click());
  expect(importProjectFolder).toHaveBeenCalledOnce();
  expect(getState).toHaveBeenCalledOnce();
  expect(onOpenProject).toHaveBeenCalledWith('p-1');
  expect(onClose).toHaveBeenCalledOnce();
});

it('keeps the dialog open when the folder picker is cancelled', async () => {
  const getState = vi.fn(async () => emptyState);
  window.tiAgent = {
    workspace: { importProjectFolder: async () => null, getState },
  } as unknown as TiAgentApi;
  const onClose = vi.fn();
  const onOpenProject = vi.fn();
  await render({ action: 'project', id: null }, { onClose, onOpenProject });
  await act(async () => dialogButton('导入已有文件夹').click());
  expect(onOpenProject).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(getState).not.toHaveBeenCalled();
});

it('reports a rejected folder without closing', async () => {
  window.tiAgent = {
    workspace: {
      importProjectFolder: async () => {
        throw new Error('请选择一个文件夹');
      },
      getState: async () => emptyState,
    },
  } as unknown as TiAgentApi;
  const onClose = vi.fn();
  await render({ action: 'project', id: null }, { onClose });
  await act(async () => dialogButton('导入已有文件夹').click());
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('请选择一个文件夹');
  expect(onClose).not.toHaveBeenCalled();
});

it('hands the new-project dialog over to the remote project panel', async () => {
  const list = vi.fn(async () => []);
  window.tiAgent = {
    remotes: {
      list,
      configHosts: async () => [],
      onHelperState: () => () => {},
      onSetupProgress: () => () => {},
    },
    workspace: { getState: async () => emptyState },
  } as unknown as TiAgentApi;
  await render({ action: 'project', id: null });
  expect(list).not.toHaveBeenCalled();

  await act(async () => dialogButton('新建远程项目').click());
  // 面板接管并自己拉一次连接列表；外层弹窗让出，不会两层叠在一起。
  expect(list).toHaveBeenCalledOnce();
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
});

it('创建项目走同一条链：建成功后刷新镜像、关弹窗、打开项目', async () => {
  const created: WorkspaceEntry = {
    id: 'p-new',
    parentId: null,
    name: '新项目',
    kind: 'project',
    path: 'D:/code/新项目',
    updatedAt: '2026-10-08T00:00:00.000Z',
  };
  const create = vi.fn(async () => created);
  const getState = vi.fn(async () => ({ ...emptyState, entries: [created] }));
  window.tiAgent = { workspace: { create, getState } } as unknown as TiAgentApi;
  const onClose = vi.fn();
  const onOpenProject = vi.fn();
  await render({ action: 'project', id: null }, { onClose, onOpenProject });
  const input = document.querySelector<HTMLInputElement>('input[aria-label="名称"]')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, '新项目');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => dialogButton('确定').click());
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ name: '新项目', kind: 'project' }));
  expect(onOpenProject).toHaveBeenCalledWith('p-new');
  expect(onClose).toHaveBeenCalledOnce();
});

it('名称是空白时给中文提示，不把校验错误原样印出来', async () => {
  const create = vi.fn(async () => external);
  window.tiAgent = {
    workspace: { create, getState: async () => emptyState },
  } as unknown as TiAgentApi;
  await render({ action: 'project', id: null });
  const input = document.querySelector<HTMLInputElement>('input[aria-label="名称"]')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, '   ');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => dialogButton('确定').click());
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('请输入名称');
  expect(create).not.toHaveBeenCalled();
});
