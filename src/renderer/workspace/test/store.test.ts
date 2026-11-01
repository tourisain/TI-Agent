// workspace/store 状态机单测：并发 load 共享一次请求、局部失败不拖垮另一半、
// 失败后可重试、refresh/setError 镜像语义（对照旧 features/projects/workspace.ts）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useWorkspaceStore } from '../store';
import type { WorkspaceEntry } from '../../../shared/api';

const workspaceState = { entries: [], directory: 'C:/tiAgent' };

function installTiAgent(handlers: { workspace?: () => Promise<unknown> }) {
  const getState = vi.fn(handlers.workspace ?? (async () => workspaceState));
  const onChanged = vi.fn(() => () => undefined);
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      tiAgent: {
        workspace: { getState, onChanged },
      },
    },
  });
  return { getState, onChanged };
}

function resetStore() {
  useWorkspaceStore.setState({
    overview: null,
    directories: {},
    workspace: { entries: [], directory: '' },
    loaded: false,
    error: null,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  resetStore();
});

describe('workspace store mirror', () => {
  it('loads a directory once, refreshes only an affected listing, and keeps unrelated row identities', async () => {
    const item = (
      id: string,
      parentId: string | null,
      kind: WorkspaceEntry['kind'] = 'folder',
    ): WorkspaceEntry => ({
      id,
      parentId,
      kind,
      name: id,
      path: id,
      updatedAt: '',
    });
    const left = item('C:/left', null, 'project');
    const right = item('C:/right', null, 'project');
    const file = item('C:/right/file', right.id, 'file');
    const overview = { ...workspaceState, entries: [left, right] };
    installTiAgent({ workspace: async () => overview });
    const list = vi.fn(async (id: string | null) => (id === left.id ? [] : [file]));
    window.tiAgent!.workspace.listLocalDirectory = list;
    useWorkspaceStore.setState({ workspace: overview, overview, directories: {} });
    await Promise.all([
      useWorkspaceStore.getState().ensureDirectory(left.id),
      useWorkspaceStore.getState().ensureDirectory(left.id),
    ]);
    expect(list).toHaveBeenCalledTimes(1);
    await useWorkspaceStore.getState().ensureDirectory(right.id);
    const prior = useWorkspaceStore
      .getState()
      .workspace.entries.find((entry) => entry.id === file.id);
    list.mockClear();
    await useWorkspaceStore.getState().refresh(['C:/left/new.txt']);
    expect(list).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledWith(left.id);
    expect(
      useWorkspaceStore.getState().workspace.entries.find((entry) => entry.id === file.id),
    ).toBe(prior);
  });

  it('does not restore directory data after it was released while a request was pending', async () => {
    installTiAgent({});
    let resolve!: (entries: WorkspaceEntry[]) => void;
    window.tiAgent!.workspace.listLocalDirectory = () =>
      new Promise((done) => {
        resolve = done;
      });
    const request = useWorkspaceStore.getState().ensureDirectory('C:/closed');
    useWorkspaceStore.getState().releaseDirectory('C:/closed');
    resolve([]);
    await request;
    expect(useWorkspaceStore.getState().directories['C:/closed']).toBeUndefined();
  });
  it('shares one request between concurrent load callers', async () => {
    const { getState, onChanged } = installTiAgent({});
    await Promise.all([useWorkspaceStore.getState().load(), useWorkspaceStore.getState().load()]);
    expect(getState).toHaveBeenCalledTimes(1);
    // 外部文件变化订阅只注册一次（模块级去重），变化回调复用 refresh 通道。
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(useWorkspaceStore.getState()).toMatchObject({
      loaded: true,
      workspace: workspaceState,
      error: null,
    });
  });

  it('records the failure reason when the workspace load rejects', async () => {
    installTiAgent({ workspace: async () => Promise.reject(new Error('workspace down')) });
    await useWorkspaceStore.getState().load();
    expect(useWorkspaceStore.getState().loaded).toBe(false);
    expect(useWorkspaceStore.getState().error).toBe('workspace down');
  });

  it('leaves loaded false on a failed workspace load so it can be retried', async () => {
    let attempts = 0;
    installTiAgent({
      workspace: () => {
        attempts += 1;
        return attempts === 1
          ? Promise.reject(new Error('db locked'))
          : Promise.resolve(workspaceState);
      },
    });
    await useWorkspaceStore.getState().load();
    expect(useWorkspaceStore.getState().loaded).toBe(false);
    expect(useWorkspaceStore.getState().error).toBe('db locked');
    await useWorkspaceStore.getState().load();
    expect(attempts).toBe(2);
    expect(useWorkspaceStore.getState().loaded).toBe(true);
  });

  it('skips the request entirely once loaded', async () => {
    const { getState } = installTiAgent({});
    await useWorkspaceStore.getState().load();
    await useWorkspaceStore.getState().load();
    expect(getState).toHaveBeenCalledTimes(1);
  });

  it('refresh replaces the workspace mirror', async () => {
    const next = { entries: [], directory: 'C:/elsewhere' };
    installTiAgent({ workspace: async () => next });
    await useWorkspaceStore.getState().refresh();
    expect(useWorkspaceStore.getState().workspace).toEqual(next);
  });

  it('setError unwraps IPC error prefixes and resets to null', () => {
    useWorkspaceStore
      .getState()
      .setError(new Error("Error invoking remote method 'workspace:get-state': Error: boom"));
    expect(useWorkspaceStore.getState().error).toBe('boom');
    useWorkspaceStore.getState().setError(null);
    expect(useWorkspaceStore.getState().error).toBeNull();
  });

  it('coalesces refreshes but reads again for changes received during an active request', async () => {
    let resolveFirst!: (value: typeof workspaceState) => void;
    const next = { ...workspaceState, directory: 'C:/updated' };
    const { getState } = installTiAgent({
      workspace: () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    });
    const first = useWorkspaceStore.getState().refresh();
    const second = useWorkspaceStore.getState().refresh();
    const third = useWorkspaceStore.getState().refresh();
    expect(getState).toHaveBeenCalledTimes(1);
    getState.mockResolvedValue(next);
    resolveFirst(workspaceState);
    await Promise.all([first, second, third]);
    expect(getState).toHaveBeenCalledTimes(2);
    expect(useWorkspaceStore.getState().workspace).toEqual(next);
  });
});
