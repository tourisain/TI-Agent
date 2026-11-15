import { BrowserWindow, ipcMain } from 'electron';
import { z } from 'zod';
import type { NotificationFilter, NotificationItem, NotificationState } from '../../shared/api';
import { markTodoRead, todoNotifications } from '../todo';
import { getDatabase } from '../database';
import { checkWorkspaceSender } from '../ipc';
import { offlineMode } from '../agent/offline';
import {
  armSystemNotifications,
  isWorkspaceWindow,
  NOTIFICATIONS_SNOOZE_KEY,
  systemNotifyRemote,
} from './system';
import {
  fetchRemoteNotifications,
  markAllRemoteRead,
  markRemoteRead,
  remoteCursor,
  remoteInstallationId,
  remoteNotifications,
  remoteRefreshStatus,
  rememberRemoteCursor,
  saveRemoteNotifications,
  setRemoteRefreshStatus,
} from './remote';

const filterSchema = z.union([z.literal('all'), z.literal('todo'), z.literal('remote')]);
const snoozeSchema = z.string().datetime().nullable();
let activeRefresh: Promise<NotificationState> | null = null;
/** 远程通知十分钟拉一次：服务端更新不频繁，没必要跟本地刷新同一个节奏。 */
const REMOTE_REFRESH_MS = 10 * 60_000;
let lastRemoteFetchAt = 0;

function notificationState(filter: NotificationFilter = 'all'): NotificationState {
  const db = getDatabase();
  const todos = filter === 'all' || filter === 'todo' ? todoNotifications() : [];
  const remote = filter === 'all' || filter === 'remote' ? remoteNotifications() : [];
  const items = [...todos, ...remote].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const snoozedUntil = snoozeSchema
    .catch(null)
    .parse(
      (
        db
          .prepare('SELECT value FROM workspace_settings WHERE key = ?')
          .get(NOTIFICATIONS_SNOOZE_KEY) as { value?: string } | undefined
      )?.value ?? null,
    );
  return {
    items: items.slice(0, 200),
    totalCount: items.length,
    unreadCount: items.filter((item) => !item.readAt).length,
    snoozedUntil,
    refresh: { todo: { lastSuccessAt: null, error: null }, remote: remoteRefreshStatus() },
  };
}

function broadcast(): NotificationState {
  const state = notificationState();
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && isWorkspaceWindow(window.webContents.getURL()))
      window.webContents.send('notifications:state', state);
  }
  return state;
}

export function initializeNotifications(): void {
  broadcast();
}

export function getNotificationState(filter?: unknown): NotificationState {
  return notificationState(filterSchema.catch('all').parse(filter ?? 'all'));
}

/**
 * 拉一次远程通知：落库 → 广播 → 必要时弹桌面提醒。
 *
 * 失败一律静默（只记状态给设置页看）：通知拉不到不该打扰用户。
 */
async function refreshRemoteNotifications(force = false): Promise<void> {
  // 离线模式：不与公网上的服务通信，远端通知不拉。
  if (offlineMode()) return;
  const now = Date.now();
  if (!force && now - lastRemoteFetchAt < REMOTE_REFRESH_MS) return;
  lastRemoteFetchAt = now;
  const outcome = await fetchRemoteNotifications({
    cursor: remoteCursor(),
    installationId: remoteInstallationId(),
  });
  if (!outcome.ok) {
    // 401：令牌失效或被吊销 —— remote.ts 里已停止再发请求，其余功能不受影响。
    setRemoteRefreshStatus(null, outcome.message);
    broadcast();
    return;
  }
  const fresh = saveRemoteNotifications(outcome.items);
  rememberRemoteCursor(outcome.cursor);
  setRemoteRefreshStatus(new Date().toISOString(), null);
  broadcast();
  // 只有 warning / critical 强提示（info 安静地待在铃铛里）；限流在 system.ts 里做。
  for (const item of fresh) {
    const view: NotificationItem = {
      id: item.id,
      source: 'remote',
      title: item.title,
      body: item.body,
      createdAt: item.createdAt,
      readAt: null,
      href: { kind: 'url', url: item.href },
    };
    systemNotifyRemote(view, item.severity);
  }
}

export function refreshNotifications(forceRemote = false): Promise<NotificationState> {
  if (activeRefresh) return activeRefresh;
  activeRefresh = (async () => {
    // 首轮刷新构成启动基线；此后新增的通知才弹系统桌面通知。
    armSystemNotifications();
    // 远程拉取放后台：网络慢不该拖住界面刷新。
    void refreshRemoteNotifications(forceRemote);
    return broadcast();
  })().finally(() => {
    activeRefresh = null;
  });
  return activeRefresh;
}

export async function markNotificationRead(idInput: unknown): Promise<NotificationState> {
  const id = z.string().min(1).max(1000).parse(idInput);
  if (id.startsWith('todo:')) {
    markTodoRead(id.slice(5));
    return broadcast();
  }
  if (id.startsWith('ntf_')) {
    markRemoteRead(id);
    return broadcast();
  }
  return broadcast();
}

export async function markAllNotificationsRead(): Promise<NotificationState> {
  markTodoRead();
  markAllRemoteRead();
  return broadcast();
}

export function setNotificationSnooze(untilInput: unknown): NotificationState {
  const until = snoozeSchema.parse(untilInput);
  const db = getDatabase();
  if (until === null)
    db.prepare('DELETE FROM workspace_settings WHERE key = ?').run(NOTIFICATIONS_SNOOZE_KEY);
  else
    db.prepare('INSERT OR REPLACE INTO workspace_settings VALUES (?, ?)').run(
      NOTIFICATIONS_SNOOZE_KEY,
      until,
    );
  return broadcast();
}

export function registerNotificationsIpc(): void {
  ipcMain.handle('notifications:get-state', (event, filter) => {
    checkWorkspaceSender(event);
    return getNotificationState(filter);
  });
  ipcMain.handle('notifications:refresh', async (event) => {
    checkWorkspaceSender(event);
    // 用户点了刷新：远程也立刻拉一次，不等十分钟的节奏。
    return refreshNotifications(true);
  });
  ipcMain.handle('notifications:mark-read', (event, id) => {
    checkWorkspaceSender(event);
    return markNotificationRead(id);
  });
  ipcMain.handle('notifications:mark-all-read', (event) => {
    checkWorkspaceSender(event);
    return markAllNotificationsRead();
  });
  ipcMain.handle('notifications:set-snooze', (event, until) => {
    checkWorkspaceSender(event);
    return setNotificationSnooze(until);
  });
}
