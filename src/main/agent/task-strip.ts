/**
 * 任务状态条：一个置顶的小窄条，常驻显示 Agent 在干什么。
 *
 * 为什么要有：长任务时用户不会一直盯着聊天页（窗口可能收在托盘里）。
 * 托盘的 tooltip 只有鼠标悬停才看得到 —— 状态条是「不看也知道」。
 *
 * 交互：点一下把主窗口调到前面；关掉它只是收起，不影响任务本身。
 */
import { BrowserWindow, ipcMain, screen } from 'electron';
import { join } from 'node:path';
import { currentTaskStatus, onTaskStatus, taskStateLabel, type TaskStatus } from './task-status';

/** 条的尺寸：右下角一条窄带，像一条通知。 */
const WIDTH = 360;
const HEIGHT = 92;
/** 带回复时多出来的高度：够放几行字，又不至于挡着一整块屏幕。 */
const REPLY_EXTRA = 132;
/** 终态留一会儿再收起：让人看见「成了」还是「挂了」。 */
const HIDE_AFTER_MS = 8000;

let stripWindow: BrowserWindow | null = null;
let hideTimer: NodeJS.Timeout | null = null;

/** 主窗口：状态条点一下要把它叫到前面。 */
function workspaceWindow(): BrowserWindow | null {
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) continue;
    if (window.webContents.getURL().includes('index.html')) return window;
  }
  return null;
}

function ensureWindow(): BrowserWindow {
  if (stripWindow && !stripWindow.isDestroyed()) return stripWindow;
  // IPC 跟着窗口走：模块加载时不碰 ipcMain（别的模块 import 这个文件时不该有副作用）。
  ipcMain.handle('task-strip:focus', () => {
    const window = workspaceWindow();
    if (!window) return false;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    return true;
  });
  ipcMain.on('task-strip:close', (event) => {
    if (stripWindow && event.sender === stripWindow.webContents) stripWindow.hide();
  });
  stripWindow = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    frame: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    backgroundColor: '#f7f7f8',
    webPreferences: {
      preload: join(__dirname, '../preload/task-strip.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  stripWindow.on('closed', () => {
    ipcMain.removeHandler('task-strip:focus');
    ipcMain.removeAllListeners('task-strip:close');
    stripWindow = null;
  });
  // 页面刚加载好时补一次状态：加载前推的那次可能还没到。
  stripWindow.webContents.on('did-finish-load', () => apply(currentTaskStatus()));
  void stripWindow.loadFile(join(__dirname, '../renderer/task-strip.html'));
  return stripWindow;
}

/**
 * 该不该露脸：跑着或在等人批就常驻，终态留一会儿，空闲就收。
 *
 * 空闲时不占屏幕位置 —— 没事的时候没人需要它。
 */
export function stripVisible(status: TaskStatus): boolean {
  return status.state !== 'idle';
}

function apply(status: TaskStatus): void {
  if (!stripVisible(status)) {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = null;
    stripWindow?.hide();
    return;
  }
  const window = ensureWindow();
  const area = screen.getPrimaryDisplay().workArea;
  // 有回复就长高一块：这一条同时也是「画中画」，用户可能在别的应用里看结果。
  const height = HEIGHT + (status.reply ? REPLY_EXTRA : 0);
  window.setBounds({
    x: area.x + area.width - WIDTH - 16,
    y: area.y + area.height - height - 16,
    width: WIDTH,
    height,
  });
  window.webContents.send('task-strip:state', {
    state: status.state,
    label: taskStateLabel(status.state),
    detail: status.detail,
    reply: status.reply,
  });
  // 置顶但不抢焦点：用户正在做的事不该被这个条打断。
  window.showInactive();
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = null;
  // 有回复就留着让人读完，别读到一半自己消失；那时只有关闭钮能收起它。
  if (!status.reply && (status.state === 'done' || status.state === 'failed'))
    hideTimer = setTimeout(() => stripWindow?.hide(), HIDE_AFTER_MS);
}

/** 启动状态条：订阅主进程的任务状态。 */
export function startTaskStrip(): void {
  onTaskStatus(apply);
  apply(currentTaskStatus());
}
