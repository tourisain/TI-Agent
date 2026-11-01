/**
 * 远程通知服务：向官方通知服务拉取通知。只读——服务端下发什么，客户端存什么，不改内容。
 *
 * 服务地址与访问令牌是**内置常量**：界面上没有可修改的地方，用户也不会误改成别处。
 * 令牌不以明文出现在二进制里（只做了一层混淆，不是密钥库），也绝不写进日志与错误信息。
 * 请求只带一个本地随机安装标识，不带任何本机数据（没有账号体系）。
 */
import { randomUUID } from 'node:crypto';
import { getDatabase } from '../database';
import { readSetting, removeSetting, writeSetting } from '../settings/prefs';
import type { NotificationItem } from '../../shared/api';

/** 通知服务地址（内置，不可改）。 */
export const REMOTE_NOTIFICATION_BASE_URL = 'https://tiagent.net';

/**
 * 内置访问令牌：拆成四段、各自异或后存着，源码里不出现完整明文。
 *
 * 这只是「不让人一眼看出来」，**不是密钥库**：应用装在别人机器上，令牌终究能被取出。
 * 真要保密得让服务端按安装发放短期令牌 —— 那是服务端的事，契约已冻结，这里不改。
 */
const TOKEN_PARTS = [
  'NC4xBT47bWtrb2ppag==',
  'D1gJCAsMWl1YDwoNCw==',
  'SB1NTUtISxtJTk5KHA==',
  'FhQQEUJHEBgSF0UQEQ==',
];
const TOKEN_KEYS = [0x5a, 0x3c, 0x7f, 0x21];

/** 解出内置令牌：只在内存里用一次，绝不入日志。 */
export function remoteNotificationToken(): string {
  return TOKEN_PARTS.map((part, index) => {
    const bytes = Buffer.from(part, 'base64');
    const key = TOKEN_KEYS[index] ?? 0x5a;
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = (bytes[i] ?? 0) ^ key;
    return bytes.toString('utf8');
  }).join('');
}

/** 本机安装标识：随机 UUID，只在本机存着，服务端只记录不校验。 */
const INSTALLATION_KEY = 'notification_installation_id';
const CURSOR_KEY = 'notification_cursor';

export function remoteInstallationId(): string {
  const existing = readSetting(INSTALLATION_KEY);
  if (existing) return existing;
  const id = randomUUID();
  writeSetting(INSTALLATION_KEY, id);
  return id;
}

/** 上次拉到的游标；服务端按「createdAt >= since」返回，等于游标的那条会再来一次（靠 id 去重）。 */
export function remoteCursor(): string | null {
  return readSetting(CURSOR_KEY) ?? null;
}

function setRemoteCursor(cursor: string): void {
  writeSetting(CURSOR_KEY, cursor);
}

/** 服务端下发的通知（已按契约校验过）。 */
export interface RemoteNotification {
  id: string;
  title: string;
  body: string;
  /** 扁平字符串；空串表示没有跳转目标。非 http/https 的会被丢掉。 */
  href: string;
  createdAt: string;
  severity: 'info' | 'warning' | 'critical';
  actions: { label: string; url: string }[];
}

export type RemoteFetchOutcome =
  | { ok: true; cursor: string; items: RemoteNotification[] }
  | {
      ok: false;
      /** unauthorized＝令牌失效，客户端不再重试；rate-limited＝服务端要求退避；其余按网络故障处理。 */
      reason: 'unauthorized' | 'rate-limited' | 'network' | 'server';
      /** 建议多久后再试（毫秒）；服务端给了 Retry-After 就用它。 */
      retryAfterMs?: number;
      /** 给界面看的原因（不含令牌与请求细节）。 */
      message: string;
    };

const ID_PATTERN = /^ntf_[0-9a-f]{16}$/;
const MAX_TITLE = 80;
const MAX_BODY = 2000;
const MAX_ACTIONS = 3;
const MAX_ACTION_LABEL = 30;
const MAX_RESPONSE_BYTES = 1024 * 1024;

/** 只放行 http/https：别的协议（file:、javascript:…）一律当作没有链接。 */
export function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** 单条通知的严格校验：不合契约的条目直接丢掉，不「猜着修」。 */
export function parseRemoteNotification(value: unknown): RemoteNotification | null {
  if (typeof value !== 'object' || value === null) return null;
  const item = value as Record<string, unknown>;
  const id = typeof item.id === 'string' ? item.id : '';
  if (!ID_PATTERN.test(id)) return null;
  const title = typeof item.title === 'string' ? item.title.slice(0, MAX_TITLE) : '';
  if (!title) return null;
  const body = typeof item.body === 'string' ? item.body.slice(0, MAX_BODY) : '';
  const createdAt = typeof item.createdAt === 'string' ? item.createdAt : '';
  if (Number.isNaN(Date.parse(createdAt))) return null;
  const severity =
    item.severity === 'warning' || item.severity === 'critical' ? item.severity : 'info';
  const actions: { label: string; url: string }[] = [];
  if (Array.isArray(item.actions))
    for (const action of item.actions.slice(0, MAX_ACTIONS)) {
      if (typeof action !== 'object' || action === null) continue;
      const label =
        typeof (action as Record<string, unknown>).label === 'string'
          ? String((action as Record<string, unknown>).label).slice(0, MAX_ACTION_LABEL)
          : '';
      const url = safeHttpUrl((action as Record<string, unknown>).url);
      if (!label || !url) continue;
      actions.push({ label, url });
    }
  return { id, title, body, href: safeHttpUrl(item.href) ?? '', createdAt, severity, actions };
}

/**
 * 解析整个响应体。
 *
 * cursor 可以是空串：服务端在「还没有任何通知」时就是这么回的（真机 2026-11 验证过），
 * 这时下一次请求不带 since（全量）即可；非空但不是合法时间的 cursor 才算坏响应。
 */
export function parseRemotePayload(
  value: unknown,
): { cursor: string; items: RemoteNotification[] } | null {
  if (typeof value !== 'object' || value === null) return null;
  const payload = value as Record<string, unknown>;
  const cursor = typeof payload.cursor === 'string' ? payload.cursor : '';
  if (cursor && Number.isNaN(Date.parse(cursor))) return null;
  const raw = Array.isArray(payload.items) ? payload.items : [];
  const items: RemoteNotification[] = [];
  for (const entry of raw) {
    const item = parseRemoteNotification(entry);
    if (item) items.push(item);
  }
  return { cursor, items };
}

/**
 * 拉一次远程通知。只负责「拿到并解析」，不落库、不广播（便于纯单测）。
 *
 * fetch 可注入：单测里换成假实现，不碰网络。
 */
/** 令牌失效后不再发请求：服务端说 401 就是 401，重试只会一直被打。 */
let disabled = false;
/** 429 之后的退避时刻：到点前不再发请求。 */
let nextAttemptAt = 0;

export function remoteNotificationsDisabled(): boolean {
  return disabled;
}

export async function fetchRemoteNotifications(options: {
  baseUrl?: string;
  cursor?: string | null;
  installationId: string;
  limit?: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<RemoteFetchOutcome> {
  if (disabled) return { ok: false, reason: 'unauthorized', message: '通知服务令牌已失效' };
  if (Date.now() < nextAttemptAt)
    return {
      ok: false,
      reason: 'rate-limited',
      retryAfterMs: nextAttemptAt - Date.now(),
      message: '通知服务请求过于频繁，已推迟重试',
    };
  const base = (options.baseUrl ?? REMOTE_NOTIFICATION_BASE_URL).replace(/\/+$/, '');
  const limit = Math.min(100, Math.max(1, options.limit ?? 50));
  const url = new URL(`${base}/api/notifications`);
  url.searchParams.set('limit', String(limit));
  if (options.cursor) url.searchParams.set('since', options.cursor);
  url.searchParams.set('installationId', options.installationId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000);
  try {
    const response = await (options.fetchImpl ?? fetch)(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${remoteNotificationToken()}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (response.status === 401) {
      disabled = true;
      return { ok: false, reason: 'unauthorized', message: '通知服务令牌已失效' };
    }
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get('Retry-After') ?? '60');
      const wait = Math.max(1000, (Number.isFinite(retryAfter) ? retryAfter : 60) * 1000);
      nextAttemptAt = Date.now() + wait;
      return {
        ok: false,
        reason: 'rate-limited',
        retryAfterMs: wait,
        message: '通知服务请求过于频繁，已推迟重试',
      };
    }
    if (!response.ok)
      return { ok: false, reason: 'server', message: `通知服务返回 ${response.status}` };
    const text = await response.text();
    if (text.length > MAX_RESPONSE_BYTES)
      return { ok: false, reason: 'server', message: '通知服务响应过大' };
    const payload = parseRemotePayload(JSON.parse(text) as unknown);
    if (!payload) return { ok: false, reason: 'server', message: '通知服务响应格式不对' };
    return { ok: true, cursor: payload.cursor, items: payload.items };
  } catch {
    return { ok: false, reason: 'network', message: '连不上通知服务' };
  } finally {
    clearTimeout(timer);
  }
}

/** 落库：同一 id 覆盖旧记录，不新增副本；只保留最近 500 条。返回真正新增的条目。 */
export function saveRemoteNotifications(items: RemoteNotification[]): RemoteNotification[] {
  const db = getDatabase();
  const now = new Date().toISOString();
  // 先看哪些 id 已经在库里：重复 id 只覆盖，不算「新通知」（不重复弹桌面提醒）。
  const existing = new Set(
    (db.prepare('SELECT id FROM remote_notifications').all() as { id: string }[]).map(
      (row) => row.id,
    ),
  );
  const insert = db.prepare(
    `INSERT INTO remote_notifications (id, title, body, href, severity, actions, created_at, received_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title, body = excluded.body, href = excluded.href,
       severity = excluded.severity, actions = excluded.actions, created_at = excluded.created_at`,
  );
  db.transaction(() => {
    for (const item of items) {
      insert.run(
        item.id,
        item.title,
        item.body,
        item.href,
        item.severity,
        JSON.stringify(item.actions),
        item.createdAt,
        now,
      );
    }
    // 超出的删最老的：服务端不删，客户端也不能无限堆。
    db.prepare(
      `DELETE FROM remote_notifications WHERE id NOT IN (
         SELECT id FROM remote_notifications ORDER BY created_at DESC LIMIT 500
       )`,
    ).run();
  })();
  return items.filter((item) => !existing.has(item.id));
}

/** 上次成功与最近一次失败原因（设置页要显示，存本机）。 */
const LAST_SUCCESS_KEY = 'notification-last-success-at';
const LAST_ERROR_KEY = 'notification-last-error';

export function remoteRefreshStatus(): { lastSuccessAt: string | null; error: string | null } {
  return {
    lastSuccessAt: readSetting(LAST_SUCCESS_KEY) ?? null,
    error: readSetting(LAST_ERROR_KEY) ?? null,
  };
}

export function setRemoteRefreshStatus(success: string | null, error: string | null): void {
  if (success) writeSetting(LAST_SUCCESS_KEY, success);
  if (error) writeSetting(LAST_ERROR_KEY, error);
  else removeSetting(LAST_ERROR_KEY);
}

/** 存游标。 */
export function rememberRemoteCursor(cursor: string): void {
  setRemoteCursor(cursor);
}

/** 远程通知列表：按服务端时间倒序（不信任本地时钟做「最近」判断）。 */
export function remoteNotifications(limit = 200): NotificationItem[] {
  const rows = getDatabase()
    .prepare(
      `SELECT id, title, body, href, severity, actions, created_at, read_at
       FROM remote_notifications ORDER BY created_at DESC LIMIT ?`,
    )
    .all(limit) as {
    id: string;
    title: string;
    body: string;
    href: string | null;
    severity: string;
    actions: string | null;
    created_at: string;
    read_at: string | null;
  }[];
  return rows.map((row) => ({
    id: row.id,
    source: 'remote' as const,
    title: row.title,
    body: row.body,
    createdAt: row.created_at,
    readAt: row.read_at,
    href: { kind: 'url' as const, url: row.href ?? '' },
  }));
}

/** 标记已读（已读状态只存本地，不回传服务端）。 */
export function markRemoteRead(id: string): void {
  getDatabase()
    .prepare('UPDATE remote_notifications SET read_at = ? WHERE id = ?')
    .run(new Date().toISOString(), id);
}

/** 全部已读。 */
export function markAllRemoteRead(): void {
  getDatabase()
    .prepare('UPDATE remote_notifications SET read_at = ? WHERE read_at IS NULL')
    .run(new Date().toISOString());
}
