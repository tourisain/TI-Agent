import { BrowserWindow, Notification } from 'electron';
import type { NotificationItem } from '../../shared/api';
import { getDatabase } from '../database';
import { DESKTOP_NOTIFICATIONS_KEY } from '../settings/prefs';

// 系统桌面通知：启动基线、暂停与主窗口焦点是公共守卫，提醒开关另行约束；
// 聚焦时应用内铃铛红点已足够，避免同屏双重打扰。点击唤起主窗口。

let armed = false;

// workspace_settings 中暂停通知的键；notifications/index.ts 的读写与此处共用，避免裸字符串散落两模块。
export const NOTIFICATIONS_SNOOZE_KEY = 'notifications-snoozed-until';
// 桌面通知提醒的开关键；settings/prefs.ts 与 settings/ipc.ts 共用同一份。
// '0' 关闭（只停桌面弹窗，应用内通知列表不受影响），缺省视为开启。

/** 启动首轮刷新完成后调用；此前收集到的存量通知作为基线，不弹系统通知。 */
export function armSystemNotifications(): void {
  armed = true;
}

export function isWorkspaceWindow(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'file:' && url.pathname.endsWith('/renderer/index.html')) ||
      url.origin === 'http://127.0.0.1:5173'
    );
  } catch {
    return false;
  }
}

function workspaceWindow(): BrowserWindow | null {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && isWorkspaceWindow(window.webContents.getURL())) return window;
  }
  return null;
}

function snoozed(): boolean {
  const row = getDatabase()
    .prepare('SELECT value FROM workspace_settings WHERE key = ?')
    .get(NOTIFICATIONS_SNOOZE_KEY) as { value?: string } | undefined;
  if (!row?.value) return false;
  const until = Date.parse(row.value);
  return !Number.isNaN(until) && until > Date.now();
}

function desktopNotificationsEnabled(): boolean {
  const row = getDatabase()
    .prepare('SELECT value FROM workspace_settings WHERE key = ?')
    .get(DESKTOP_NOTIFICATIONS_KEY) as { value?: string } | undefined;
  return row?.value !== '0';
}

function showToast(title: string, body: string, onClick: () => void): void {
  const toast = new Notification({ title, body });
  toast.on('click', () => {
    const target = workspaceWindow();
    if (!target) return;
    if (target.isMinimized()) target.restore();
    target.show();
    target.focus();
    onClick();
  });
  toast.show();
}

/** 新增通知的桌面提示入口；守卫不满足时静默返回，不影响通知收集。 */
export function systemNotifyItem(item: NotificationItem): void {
  if (!armed || !Notification.isSupported() || snoozed() || !desktopNotificationsEnabled()) return;
  const window = workspaceWindow();
  // 窗口不存在（尚未创建）或正被使用时不打扰；收起到托盘的窗口不聚焦，正常弹出。
  if (!window || window.isFocused()) return;
  showToast(item.title, '', () => {
    workspaceWindow()?.webContents.send('notifications:open', item);
  });
}

/** 系统提醒（Agent 任务通知等）：与通知中心同一套守卫，点击仅唤起主窗口。 */
export function systemNotifyToast(title: string, body: string): void {
  if (!armed || !Notification.isSupported() || snoozed()) return;
  const window = workspaceWindow();
  if (!window || window.isFocused()) return;
  showToast(title, body, () => {});
}

/** 远程通知的桌面弹窗限流：每小时最多 5 条 —— 服务端推多了也不能把用户淹了。 */
const REMOTE_TOAST_PER_HOUR = 5;
let remoteToastWindowStart = 0;
let remoteToastCount = 0;

/**
 * 远程通知的桌面提示：只对 warning / critical 强提示（info 安静地待在铃铛里），
 * 且每小时最多 5 条。免打扰与「窗口在前台不打扰」沿用同一套守卫。
 */
export function systemNotifyRemote(
  item: NotificationItem,
  severity: 'info' | 'warning' | 'critical',
): void {
  if (severity === 'info') return;
  const now = Date.now();
  if (now - remoteToastWindowStart > 3_600_000) {
    remoteToastWindowStart = now;
    remoteToastCount = 0;
  }
  if (remoteToastCount >= REMOTE_TOAST_PER_HOUR) return;
  remoteToastCount += 1;
  systemNotifyItem(item);
}
