import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { UpdateBackupInfo, UpdateSnapshot } from '../../../shared/update';

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, () => Promise<UpdateSnapshot>>(),
  listeners: new Map<string, (value: unknown) => void>(),
  checkForUpdates: vi.fn(),
  downloadUpdate: vi.fn(),
  quitAndInstall: vi.fn(),
  setPendingInstall: vi.fn(),
  isPackaged: true,
  openExternal: vi.fn(),
  backupBeforeUpdate: vi.fn<() => Promise<UpdateBackupInfo>>(async () => ({
    status: 'saved',
    path: 'C:/backup',
  })),
}));
vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return mocks.isPackaged;
    },
    getVersion: () => '1.0.0',
  },
  BrowserWindow: {
    getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: vi.fn() } }],
  },
  ipcMain: {
    handle: (name: string, handler: () => Promise<UpdateSnapshot>) =>
      mocks.handlers.set(name, handler),
  },
  shell: { openExternal: mocks.openExternal },
}));
vi.mock('electron-updater', () => ({
  autoUpdater: {
    checkForUpdates: mocks.checkForUpdates,
    downloadUpdate: mocks.downloadUpdate,
    quitAndInstall: mocks.quitAndInstall,
    on: (name: string, listener: (value: unknown) => void) => mocks.listeners.set(name, listener),
    autoDownload: true,
    autoInstallOnAppQuit: true,
    allowPrerelease: true,
    allowDowngrade: true,
    set channel(_value: string) {
      this.allowDowngrade = true;
    },
  },
}));
vi.mock('../../ipc', () => ({ checkWorkspaceSender: vi.fn() }));
vi.mock('../backup', () => ({ backupBeforeUpdate: mocks.backupBeforeUpdate }));
vi.mock('../../settings/prefs', () => ({
  savedPendingInstall: () => false,
  setPendingInstall: mocks.setPendingInstall,
  // 安装留痕：这里只要不炸，安装流程的断言照旧成立。
  setUpdateInstalling: vi.fn(),
  updateInstalling: () => '',
}));

const invoke = (action: string) => mocks.handlers.get(`update:${action}`)!();
function pending() {
  let resolve!: (result: unknown) => void;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal('process', { ...process, platform: 'win32' });
  mocks.isPackaged = true;
  mocks.handlers.clear();
  mocks.listeners.clear();
  // 自动下载走的是 updater 自己那条 downloadPromise；这里让它复用 downloadUpdate，
  // 测试才能对「下载失败 → 重试」这条路径做断言。
  mocks.downloadUpdate.mockResolvedValue(['installer.exe']);
  mocks.checkForUpdates.mockImplementation(async () => ({
    isUpdateAvailable: true,
    updateInfo: { version: '1.0.1' },
    downloadPromise: mocks.downloadUpdate(),
  }));
  const { registerUpdateIpc } = await import('../index');
  registerUpdateIpc();
});

afterEach(() => vi.unstubAllGlobals());

it.each([true, false])(
  'Linux packaged=%s 从初始状态即禁用更新且所有入口不联网或安装',
  async (packaged) => {
    vi.stubGlobal('process', { ...process, platform: 'linux' });
    mocks.isPackaged = packaged;
    for (const action of ['get-state', 'check', 'download', 'install']) {
      expect(await invoke(action)).toMatchObject({
        phase: 'unsupported',
        reason: 'platform-unsupported',
        version: null,
      });
    }
    await invoke('defer-install');
    await invoke('open-download-page');
    expect(mocks.checkForUpdates).not.toHaveBeenCalled();
    expect(mocks.downloadUpdate).not.toHaveBeenCalled();
    expect(mocks.quitAndInstall).not.toHaveBeenCalled();
    expect(mocks.setPendingInstall).not.toHaveBeenCalled();
    expect(mocks.openExternal).not.toHaveBeenCalled();
    expect(mocks.listeners.size).toBe(0);
  },
);

it('Mac packaged 与 Windows 同流程：检查到更新就自动下载到待安装', async () => {
  vi.stubGlobal('process', { ...process, platform: 'darwin' });
  const state = await invoke('check');
  expect(state).toMatchObject({ phase: 'ready', version: '1.0.1' });
  expect(mocks.checkForUpdates).toHaveBeenCalledTimes(1);
  await invoke('open-download-page');
  expect(mocks.openExternal).toHaveBeenCalledTimes(1);
});

it('强制更新：自动下载，关闭退出即装与降级，只查正式版', async () => {
  const state = await invoke('check');
  expect(state.phase).toBe('ready');
  expect(state.version).toBe('1.0.1');
  const { autoUpdater } = await import('electron-updater');
  // 自动下载开着：检测到就下，用户不必点「下载更新」。
  expect(autoUpdater.autoDownload).toBe(true);
  expect(autoUpdater.autoInstallOnAppQuit).toBe(false);
  expect(autoUpdater.autoRunAppAfterInstall).toBe(true);
  expect(autoUpdater.allowPrerelease).toBe(false);
  expect(autoUpdater.allowDowngrade).toBe(false);
  expect(mocks.quitAndInstall).not.toHaveBeenCalled();
});

it('check 进行中重复请求不重入', async () => {
  const operation = pending();
  mocks.checkForUpdates.mockReturnValueOnce(operation.promise);
  const first = invoke('check');
  expect((await invoke('check')).phase).toBe('checking');
  expect(mocks.checkForUpdates).toHaveBeenCalledTimes(1);
  operation.resolve({ isUpdateAvailable: false, updateInfo: { version: '1.0.0' } });
  expect((await first).phase).toBe('up-to-date');
});

it('download 进行中重复请求不重入', async () => {
  // 先把状态退回「有更新但没下」：下载失败过的那条路径。
  mocks.downloadUpdate.mockRejectedValueOnce(new Error('network down'));
  await invoke('check');
  const operation = pending();
  mocks.downloadUpdate.mockReturnValueOnce(operation.promise);
  const first = invoke('download');
  expect((await invoke('download')).phase).toBe('downloading');
  expect(mocks.downloadUpdate).toHaveBeenCalledTimes(2);
  operation.resolve(['installer.exe']);
  expect((await first).phase).toBe('ready');
});

it('检查到更新时自动下载到待安装，不停在「有更新」', async () => {
  const state = await invoke('check');
  expect(state.phase).toBe('ready');
  expect(state.version).toBe('1.0.1');
});

it('下载进度、失败重试与缓存命中均由同一状态流程处理', async () => {
  mocks.downloadUpdate.mockRejectedValueOnce(new Error('network down'));
  await invoke('check');
  const operation = pending();
  mocks.downloadUpdate.mockReturnValueOnce(operation.promise);
  const downloading = invoke('download');
  mocks.listeners.get('download-progress')!({ percent: 42, transferred: 42, total: 100 });
  expect((await invoke('get-state')).progress).toBe(0.42);
  expect(await invoke('get-state')).toMatchObject({ transferred: 42, total: 100 });
  operation.resolve(['cached-installer.exe']);
  expect((await downloading).phase).toBe('ready');
  expect(mocks.quitAndInstall).not.toHaveBeenCalled();
});

it('安装前自动备份，备份结果随快照上报', async () => {
  await invoke('check');
  await invoke('install');
  expect(mocks.backupBeforeUpdate).toHaveBeenCalledTimes(1);
  expect((await invoke('get-state')).backup).toMatchObject({ status: 'saved' });
});

it('备份失败不阻断安装，但结果如实上报', async () => {
  mocks.backupBeforeUpdate.mockResolvedValueOnce({ status: 'failed', reason: '磁盘满' });
  await invoke('check');
  await invoke('install');
  expect(mocks.quitAndInstall).toHaveBeenCalledTimes(1);
  expect((await invoke('get-state')).backup).toMatchObject({ status: 'failed' });
});

it('更新文件校验失败不会进入待安装，允许重新下载', async () => {
  // 自动下载阶段就失败：检查本身不报错，失败落在下载那一步。
  mocks.checkForUpdates.mockResolvedValueOnce({
    isUpdateAvailable: true,
    updateInfo: { version: '1.0.1' },
    downloadPromise: Promise.reject(
      Object.assign(new Error('checksum mismatch'), { code: 'ERR_CHECKSUM_MISMATCH' }),
    ),
  });
  const failed = await invoke('check');
  expect(failed).toMatchObject({ phase: 'error', failedAt: 'download', reason: 'invalid-update' });
  expect(await invoke('install')).toEqual(failed);
  expect((await invoke('download')).phase).toBe('ready');
  expect(mocks.quitAndInstall).not.toHaveBeenCalled();
});

it('100% 不直接允许安装，正式完成事件在 Promise 收尾前就能进入 ready', async () => {
  mocks.downloadUpdate.mockRejectedValueOnce(new Error('network down'));
  await invoke('check');
  const operation = pending();
  mocks.downloadUpdate.mockReturnValueOnce(operation.promise);
  const downloading = invoke('download');
  mocks.listeners.get('download-progress')!({ percent: 100, transferred: 100, total: 100 });
  expect((await invoke('get-state')).phase).toBe('downloading');
  mocks.listeners.get('update-downloaded')!({ version: '0.9.0' });
  expect((await invoke('get-state')).phase).toBe('downloading');
  mocks.listeners.get('update-downloaded')!({ version: '1.0.1' });
  expect((await invoke('get-state')).phase).toBe('ready');
  operation.resolve(['installer.exe']);
  expect((await downloading).phase).toBe('ready');
});

it('缺少 latest.yml 是检查失败，不能报已是最新，且可重试', async () => {
  mocks.checkForUpdates.mockRejectedValueOnce(
    Object.assign(new Error('404'), { code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' }),
  );
  expect(await invoke('check')).toMatchObject({
    phase: 'error',
    reason: 'feed-unavailable',
    failedAt: 'check',
  });
  // 重试成功：检测到就自动下载，落到待安装。
  expect((await invoke('check')).phase).toBe('ready');
});

it('开发运行不联网检查', async () => {
  mocks.isPackaged = false;
  expect((await invoke('check')).phase).toBe('unsupported');
  expect(mocks.checkForUpdates).not.toHaveBeenCalled();
});

it('推迟只在 ready 落盘，安装先清标记且只启动一次，不提前宣称成功', async () => {
  await invoke('defer-install');
  expect(mocks.setPendingInstall).not.toHaveBeenCalled();
  await invoke('check');
  await invoke('defer-install');
  expect(mocks.setPendingInstall).toHaveBeenCalledWith(true);
  expect((await invoke('install')).phase).toBe('installing');
  expect(mocks.setPendingInstall).toHaveBeenLastCalledWith(false);
  await invoke('install');
  expect(mocks.quitAndInstall).toHaveBeenCalledExactlyOnceWith(false, true);
});

it('安装器异步启动失败会解除安装中状态', async () => {
  await invoke('check');
  await invoke('download');
  await invoke('install');
  mocks.listeners.get('error')!(new Error('installer spawn failed'));
  expect(await invoke('get-state')).toMatchObject({ phase: 'error', failedAt: 'install' });
});

it('清除待装标记失败时不启动安装器', async () => {
  await invoke('check');
  await invoke('download');
  mocks.setPendingInstall.mockImplementationOnce(() => {
    throw new Error('database failure');
  });
  expect((await invoke('install')).phase).toBe('error');
  expect(mocks.quitAndInstall).not.toHaveBeenCalled();
});

it('手动下载兜底指向更新源目录', async () => {
  await invoke('open-download-page');
  expect(mocks.openExternal).toHaveBeenCalledWith('https://tiagent.net/update/');
});
