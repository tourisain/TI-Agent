export type NotificationSource = 'todo' | 'remote';
export type NotificationFilter = 'all' | NotificationSource;
export interface NotificationItem {
  id: string;
  source: NotificationSource;
  title: string;
  body: string;
  createdAt: string;
  readAt: string | null;
  /** 跳转目标：本地待办进应用内，远程通知走系统浏览器（只允许 http/https）。 */
  href: { kind: 'todo'; todoId: string } | { kind: 'url'; url: string };
}
export interface NotificationState {
  items: readonly NotificationItem[];
  totalCount: number;
  unreadCount: number;
  snoozedUntil: string | null;
  refresh: Record<
    NotificationSource,
    { lastSuccessAt: string | null; error: string | null } | null
  >;
}
export interface NotificationsApi {
  getState(filter?: NotificationFilter): Promise<NotificationState>;
  refresh(): Promise<NotificationState>;
  markRead(id: string): Promise<NotificationState>;
  markAllRead(): Promise<NotificationState>;
  setSnooze(until: string | null): Promise<NotificationState>;
  onUpdate(listener: (state: NotificationState) => void): () => void;
  onOpen(listener: (item: NotificationItem) => void): () => void;
}
