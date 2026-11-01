import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotificationItem } from '../../../shared/api';

const state = vi.hoisted(() => ({
  todos: [] as NotificationItem[],
  remote: [] as NotificationItem[],
  remoteStatus: { lastSuccessAt: null as string | null, error: null as string | null },
  todoState: { syncedAt: null as string | null, error: null as string | null },
  markTodoRead: vi.fn(),
  markRemoteRead: vi.fn(),
  snoozed: null as string | null,
}));

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
}));
vi.mock('../../todo', () => ({
  getTodoState: () => state.todoState,
  markTodoRead: state.markTodoRead,
  todoNotifications: () => state.todos,
}));
vi.mock('../system', () => ({
  armSystemNotifications: vi.fn(),
  isWorkspaceWindow: () => false,
  NOTIFICATIONS_SNOOZE_KEY: 'notifications-snoozed-until',
  systemNotifyRemote: vi.fn(),
}));
vi.mock('../remote', () => ({
  fetchRemoteNotifications: vi.fn(async () => ({ ok: true, cursor: 'c', items: [] })),
  markAllRemoteRead: vi.fn(),
  markRemoteRead: state.markRemoteRead,
  remoteCursor: () => null,
  remoteInstallationId: () => 'inst-1',
  remoteNotifications: () => state.remote,
  remoteRefreshStatus: () => state.remoteStatus,
  rememberRemoteCursor: vi.fn(),
  saveRemoteNotifications: vi.fn(() => []),
  setRemoteRefreshStatus: vi.fn(),
}));
vi.mock('../../database', () => ({
  getDatabase: () => ({
    prepare: () => ({
      get: () => (state.snoozed === null ? undefined : { value: state.snoozed }),
      run: (_key: string, value: string) => {
        state.snoozed = value;
      },
    }),
  }),
}));

import {
  getNotificationState,
  markAllNotificationsRead,
  markNotificationRead,
  refreshNotifications,
  setNotificationSnooze,
} from '..';

const todo = (id: string, readAt: string | null): NotificationItem => ({
  id: `todo:${id}`,
  source: 'todo',
  title: `待办 ${id}`,
  body: '',
  createdAt: '2026-09-16T00:00:00.000Z',
  readAt,
  href: { kind: 'todo', todoId: id },
});

const remote = (id: string, readAt: string | null): NotificationItem => ({
  id,
  source: 'remote',
  title: `服务通知 ${id}`,
  body: '',
  createdAt: '2026-09-17T00:00:00.000Z',
  readAt,
  href: { kind: 'url', url: 'https://tiagent.net/' },
});

beforeEach(() => {
  state.todos = [];
  state.remote = [];
  state.remoteStatus = { lastSuccessAt: null, error: null };
  state.todoState = { syncedAt: null, error: null };
  state.snoozed = null;
  state.markTodoRead.mockClear();
  state.markRemoteRead.mockClear();
});

describe('通知中心（待办 + 服务通知两个来源）', () => {
  it('只收集待办通知并统计未读', () => {
    state.todos = [todo('a', null), todo('b', '2026-09-16T01:00:00.000Z')];
    const notification = getNotificationState();
    expect(notification.items).toHaveLength(2);
    expect(notification.totalCount).toBe(2);
    expect(notification.unreadCount).toBe(1);
    expect(Object.keys(notification.refresh)).toEqual(['todo', 'remote']);
  });

  it('按来源过滤时各回各的', () => {
    state.todos = [todo('a', null)];
    state.remote = [remote('ntf_9f2c1a8b7d4e6f10', null)];
    expect(getNotificationState('todo').items).toHaveLength(1);
    expect(getNotificationState('remote').items).toHaveLength(1);
    expect(getNotificationState('all').items).toHaveLength(2);
  });

  it('标记单条已读：待办与远程各走各的', async () => {
    state.todos = [todo('a', null)];
    await markNotificationRead('todo:a');
    expect(state.markTodoRead).toHaveBeenCalledWith('a');
    await markNotificationRead('ntf_9f2c1a8b7d4e6f10');
    expect(state.markRemoteRead).toHaveBeenCalledWith('ntf_9f2c1a8b7d4e6f10');
  });

  it('全部已读时清空待办已读状态', async () => {
    state.todos = [todo('a', null)];
    await markAllNotificationsRead();
    expect(state.markTodoRead).toHaveBeenCalledWith();
  });

  it('保存全局免打扰时间戳且不改变未读数', async () => {
    state.todos = [todo('a', null)];
    setNotificationSnooze('2026-09-16T01:00:00.000Z');
    expect(getNotificationState().snoozedUntil).toBe('2026-09-16T01:00:00.000Z');
    expect(getNotificationState().unreadCount).toBe(1);
  });

  it('刷新返回当前状态', async () => {
    state.todos = [todo('a', null)];
    const state2 = await refreshNotifications();
    expect(state2.items).toHaveLength(1);
  });
});
