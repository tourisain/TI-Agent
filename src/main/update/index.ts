// 应用内更新：主进程持有状态，electron-updater 负责版本比较、校验、差分下载与 NSIS 安装。
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import { checkWorkspaceSender } from '../ipc';
import {
  savedPendingInstall,
  setPendingInstall,
  setUpdateInstalling,
  updateInstalling,
} from '../settings/prefs';
import { offlineMode } from '../agent/offline';
import { failureEvent, initialUpdateState, reduceUpdate, type UpdateEvent } from './state';
import { backupBeforeUpdate } from './backup';
import type { UpdateReason, UpdateSnapshot, UpdateStep } from '../../shared/update';

const DOWNLOAD_PAGE_URL = 'https://tiagent.net/update/';
export const BACKGROUND_CHECK_INTERVAL = 2 * 60 * 60 * 1000;
export const BACKGROUND_CHECK_DELAY = 30_000;
export const PENDING_INSTALL_DELAY = 5_000;
// 目前只有 Windows 与 macOS 发布更新产物；其余平台保持 unsupported，不发起任何更新请求。
function updatesAvailable(): boolean {
  return process.platform === 'win32' || process.platform === 'darwin';
}

let snapshot: UpdateSnapshot | null = null;
let configured = false;

function currentState(): UpdateSnapshot {
  if (!snapshot) {
    snapshot = initialUpdateState({ currentVersion: app.getVersion() });
    if (!updatesAvailable()) {
      snapshot = {
        ...snapshot,
        phase: 'unsupported',
        reason: 'platform-unsupported',
        failedAt: 'check',
      };
    }
  }
  return snapshot;
}

function dispatch(event: UpdateEvent): UpdateSnapshot {
  const previous = currentState();
  snapshot = reduceUpdate(previous, event);
  if (snapshot !== previous) {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send('update:state', snapshot);
    }
  }
  return snapshot;
}

function fail(step: UpdateStep, error: unknown): UpdateSnapshot {
  const code = (error as { code?: string } | null)?.code ?? '';
  const reason: UpdateReason =
    code === 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND' ||
    code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' ||
    code.startsWith('ERR_HTTP_')
      ? 'feed-unavailable'
      : code.includes('CHECKSUM') ||
          code === 'ERR_UPDATER_INVALID_SIGNATURE' ||
          code === 'ERR_UPDATER_INVALID_UPDATE_INFO'
        ? 'invalid-update'
        : code === 'ERR_CANCELLED'
          ? 'cancelled'
          : 'failed';
  return dispatch(
    failureEvent(step, reason, error instanceof Error ? error.message : String(error)),
  );
}

function configureUpdater(): void {
  if (configured) return;
  configured = true;
  // 强制更新：检测到新版本就自动下载，不用用户点「下载更新」。
  // 安装仍由用户确认（可以推迟到下次启动），退出或推迟提醒不能绕过保存工作区。
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.autoRunAppAfterInstall = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.channel = 'latest';
  autoUpdater.allowDowngrade = false;
  autoUpdater.on('download-progress', ({ percent, transferred, total }) => {
    dispatch({ type: 'download/progress', progress: percent / 100, transferred, total });
  });
  autoUpdater.on('update-downloaded', ({ version }) => {
    if (currentState().version === version) dispatch({ type: 'download/finished' });
  });
  autoUpdater.on('error', (error) => {
    // check/download 的 Promise 处理失败；安装器启动后只能通过事件报告错误。
    if (currentState().phase === 'installing') fail('install', error);
    else console.error('Update failed', error);
  });
}

async function beginCheck(): Promise<UpdateSnapshot> {
  const previous = currentState();
  if (previous.reason === 'platform-unsupported') return previous;
  const started = dispatch({ type: 'check/started' });
  if (started === previous) return started;
  if (!app.isPackaged) return dispatch(failureEvent('check', 'not-packaged', null));
  try {
    configureUpdater();
    const result = await autoUpdater.checkForUpdates();
    if (!result) throw new Error('更新检查未返回结果');
    const checkedAt = new Date().toISOString();
    if (!result.isUpdateAvailable) return dispatch({ type: 'check/up-to-date', checkedAt });
    dispatch({ type: 'check/available', version: result.updateInfo.version, checkedAt });
    // 强制更新：检测到就自动下载。autoDownload 已开，检查结果里带着 downloadPromise
    // —— 自己再调一次 downloadUpdate 会和它抢同一个下载（内部有去重，但状态机会乱）。
    // 进度事件由 autoUpdater 的 download-progress 事件驱动，这里只等它落地。
    dispatch({ type: 'download/started' });
    try {
      await (result.downloadPromise ?? autoUpdater.downloadUpdate());
    } catch (error) {
      return fail('download', error);
    }
    // update-downloaded 事件会 dispatch finished；这里再补一次，
    // 免得事件先于 await 到达时状态停在 downloading（事件已被状态机丢弃）。
    if (currentState().phase === 'downloading') dispatch({ type: 'download/finished' });
    // 下载完成就备份：那时应用还在跑，用户能看见备份路径。
    await backupNow(result.updateInfo.version);
    return currentState();
  } catch (error) {
    return fail('check', error);
  }
}

async function beginDownload(): Promise<UpdateSnapshot> {
  const previous = currentState();
  const started = dispatch({ type: 'download/started' });
  if (started === previous) return started;
  try {
    const files = await autoUpdater.downloadUpdate();
    if (files.length === 0) throw new Error('更新安装包未下载完成');
    const finished = dispatch({ type: 'download/finished' });
    // 下载完成就备份：那时应用还在跑，用户能看见备份路径。
    // 备份的是「更新前的状态」，此刻的数据与点安装时一致。
    await backupNow(finished.version ?? app.getVersion());
    return currentState();
  } catch (error) {
    return fail('download', error);
  }
}

/**
 * 更新前把对话、笔记、工作目录与技能备份到工作目录下的「更新备份」。
 * 备份失败不阻断更新（否则等于谁都更新不了），但结果如实上报给界面。
 * 已经备份过就不重复做（自动下载与手动下载可能都走到这里）。
 */
async function backupNow(version: string): Promise<void> {
  if (currentState().backup?.status === 'saved') return;
  const backup = await backupBeforeUpdate(version);
  dispatch({ type: 'backup/saved', backup });
}

async function beginInstall(): Promise<UpdateSnapshot> {
  const previous = currentState();
  const started = dispatch({ type: 'install/started' });
  if (started === previous) return started;
  try {
    // 先落盘「要装哪个版本」：安装器被拦下时进程已经退了，下次启动只能靠这条说清。
    setUpdateInstalling(previous.version ?? '');
    setPendingInstall(false);
    // 备份已在下载完成时做过（那时用户还能看见备份路径）。
    // 返回只表示已请求安装，不能宣称安装成功；新进程会从实际版本重新开始。
    autoUpdater.quitAndInstall(false, true);
    return currentState();
  } catch (error) {
    return fail('install', error);
  }
}

/**
 * 上次发起过安装、但版本没变：说清一次。
 *
 * 最坏路径是「闪退 + 还是旧版本 + 设置页显示已是最新」—— 用户只会反复点「立即更新」，
 * 每次都重复同一次闪退，而不会有任何线索。
 */
export function reportMissedInstall(): void {
  const target = updateInstalling();
  if (!target) return;
  setUpdateInstalling('');
  if (target === app.getVersion()) return;
  void dialog.showMessageBox({
    type: 'warning',
    title: '上次更新没有装上',
    message: `上次更新到 ${target} 没有完成，当前还是 ${app.getVersion()}。`,
    detail:
      '安装可能被安全软件、SmartScreen 或权限提示拦下了。可以到 ' +
      DOWNLOAD_PAGE_URL +
      ' 手动下载安装。',
    buttons: ['知道了'],
  });
}

export function registerUpdateIpc(): void {
  ipcMain.handle('update:get-state', (event) => {
    checkWorkspaceSender(event);
    return currentState();
  });
  ipcMain.handle('update:check', (event) => {
    checkWorkspaceSender(event);
    return beginCheck();
  });
  ipcMain.handle('update:download', (event) => {
    checkWorkspaceSender(event);
    return beginDownload();
  });
  ipcMain.handle('update:install', (event) => {
    checkWorkspaceSender(event);
    return beginInstall();
  });
  ipcMain.handle('update:defer-install', (event) => {
    checkWorkspaceSender(event);
    if (currentState().phase === 'ready') setPendingInstall(true);
  });
  // 强制更新的另一条路：退出应用。走 app.quit 而不是 process.exit，
  // 这样会话收尾、备份与托盘清理都照常执行。
  ipcMain.handle('update:quit', (event) => {
    checkWorkspaceSender(event);
    app.quit();
  });
  ipcMain.handle('update:open-download-page', async (event) => {
    checkWorkspaceSender(event);
    if (updatesAvailable()) await shell.openExternal(DOWNLOAD_PAGE_URL);
  });
}

function hasWindow(): boolean {
  return BrowserWindow.getAllWindows().some((window) => !window.isDestroyed());
}

function backgroundCheck(): void {
  if (app.isPackaged && hasWindow()) void beginCheck();
}

export function startBackgroundUpdateCheck(): () => void {
  // Windows 与 macOS 的更新产物发布在同一 CDN 目录，后台检查共用同一条流程。
  if (!updatesAvailable()) return () => {};
  // 离线模式：不查更新（那是一次出网请求）。
  if (offlineMode()) return () => {};
  const timer = setInterval(backgroundCheck, BACKGROUND_CHECK_INTERVAL);
  const initial = setTimeout(backgroundCheck, BACKGROUND_CHECK_DELAY);
  const pending = setTimeout(() => {
    void preparePendingUpdate().catch((error) => console.error('Pending update failed', error));
  }, PENDING_INSTALL_DELAY);
  return () => {
    clearInterval(timer);
    clearTimeout(initial);
    clearTimeout(pending);
  };
}

/** 重启后重新核对更新并复用 updater 的下载缓存，只准备到 ready，仍需用户确认。 */
async function preparePendingUpdate(): Promise<void> {
  if (!app.isPackaged || !hasWindow() || !savedPendingInstall()) return;
  setPendingInstall(false);
  // beginCheck 内部会一路走到 ready（检测到就自动下载），这里等它完成即可。
  await beginCheck();
}
