// 远程通知：契约解析、状态码处理、去重落库与上限。
import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  db: null as Database.Database | null,
  root: '',
}));
vi.mock('electron', () => ({ app: { getPath: () => state.root } }));
vi.mock('../../database', () => ({ getDatabase: () => state.db }));
vi.mock('../../settings/prefs', () => ({
  readSetting: () => undefined,
  writeSetting: () => {},
  removeSetting: () => {},
}));

import type { RemoteNotification } from '../remote';

// 模块里有「令牌失效后不再请求」这类运行期状态：每个用例重新载入一份，状态互不干扰。
let remote: typeof import('../remote');

function createDb(): Database.Database {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE remote_notifications (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    href TEXT,
    severity TEXT NOT NULL DEFAULT 'info',
    actions TEXT,
    created_at TEXT NOT NULL,
    received_at TEXT NOT NULL,
    read_at TEXT
  )`);
  return db;
}

const item = (over: Partial<RemoteNotification> = {}): RemoteNotification => ({
  id: 'ntf_9f2c1a8b7d4e6f10',
  title: '新版 2.24.0 已发布',
  body: '建议升级到最新版本。',
  href: 'https://tiagent.net/update/',
  createdAt: '2026-11-01T04:24:12+00:00',
  severity: 'info',
  actions: [{ label: '查看', url: 'https://tiagent.net/update/' }],
  ...over,
});

beforeEach(async () => {
  vi.resetModules();
  state.db = createDb();
  remote = await import('../remote');
});
afterEach(() => {
  state.db?.close();
  state.db = null;
});

describe('契约解析', () => {
  it('合法条目原样解析', () => {
    const parsed = remote.parseRemoteNotification({
      id: 'ntf_9f2c1a8b7d4e6f10',
      title: '新版已发布',
      body: '正文',
      href: 'https://tiagent.net/update/',
      createdAt: '2026-11-01T04:24:12+00:00',
      severity: 'warning',
      actions: [{ label: '查看', url: 'https://tiagent.net/update/' }],
    });
    expect(parsed).toMatchObject({
      id: 'ntf_9f2c1a8b7d4e6f10',
      title: '新版已发布',
      severity: 'warning',
      href: 'https://tiagent.net/update/',
    });
  });

  it('id 不合规、标题为空、时间不可解析的条目直接丢掉', () => {
    expect(remote.parseRemoteNotification({ ...item(), id: 'ntf_ZZZZ' })).toBeNull();
    expect(remote.parseRemoteNotification({ ...item(), id: 'other' })).toBeNull();
    expect(remote.parseRemoteNotification({ ...item(), title: '' })).toBeNull();
    expect(remote.parseRemoteNotification({ ...item(), createdAt: '昨天' })).toBeNull();
  });

  it('非 http/https 的链接被忽略，其余字段照收', () => {
    const parsed = remote.parseRemoteNotification({
      ...item(),
      href: 'javascript:alert(1)',
      actions: [{ label: '坏链接', url: 'file:///C:/Windows' }],
    });
    expect(parsed?.href).toBe('');
    expect(parsed?.actions).toEqual([]);
  });

  it('severity 只认三种，其余按 info 处理', () => {
    expect(remote.parseRemoteNotification({ ...item(), severity: 'critical' })?.severity).toBe(
      'critical',
    );
    expect(remote.parseRemoteNotification({ ...item(), severity: 'nope' })?.severity).toBe('info');
  });

  it('只放行 http/https 的链接', () => {
    expect(remote.safeHttpUrl('https://tiagent.net/')).toBe('https://tiagent.net/');
    expect(remote.safeHttpUrl('http://tiagent.net/')).toBe('http://tiagent.net/');
    expect(remote.safeHttpUrl('file:///C:/Windows')).toBeNull();
    expect(remote.safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(remote.safeHttpUrl('')).toBeNull();
  });

  it('游标为空是合法的（还没有任何通知），非空但不是时间才作废', () => {
    expect(remote.parseRemotePayload({ cursor: '', items: [] })).toEqual({ cursor: '', items: [] });
    expect(remote.parseRemotePayload({ cursor: '昨天', items: [] })).toBeNull();
    const payload = remote.parseRemotePayload({
      cursor: '2026-11-01T04:24:12+00:00',
      items: [item(), { id: 'bad' }],
    });
    expect(payload?.items).toHaveLength(1);
  });
});

describe('拉取', () => {
  it('带上游标、条数与安装标识，令牌走 Authorization 头', async () => {
    let seen = '';
    let auth = '';
    const outcome = await remote.fetchRemoteNotifications({
      cursor: '2026-11-01T04:00:00+00:00',
      installationId: 'inst-1',
      fetchImpl: async (url, init) => {
        seen = String(url);
        auth = String((init?.headers as Record<string, string>)?.Authorization ?? '');
        return new Response(
          JSON.stringify({ cursor: '2026-11-01T04:24:12+00:00', items: [item()] }),
          { status: 200 },
        );
      },
    });
    expect(outcome.ok).toBe(true);
    expect(seen.startsWith(`${remote.REMOTE_NOTIFICATION_BASE_URL}/api/notifications`)).toBe(true);
    expect(seen).toContain('since=2026-11-01T04%3A00%3A00%2B00%3A00');
    expect(seen).toContain('limit=50');
    expect(seen).toContain('installationId=inst-1');
    expect(auth.startsWith('Bearer ntk_')).toBe(true);
    // 令牌明文不出现在源码里：只有解码后的运行时值。
    expect(remote.remoteNotificationToken()).toMatch(/^ntk_[0-9a-f]{48}$/);
  });

  it('401 表示令牌失效，客户端据此停止重试', async () => {
    const outcome = await remote.fetchRemoteNotifications({
      installationId: 'inst-1',
      fetchImpl: async () => new Response('', { status: 401 }),
    });
    expect(outcome).toMatchObject({ ok: false, reason: 'unauthorized' });
    // 之后不再发请求：服务端说 401 就是 401，重试只会一直被打。
    let called = false;
    const again = await remote.fetchRemoteNotifications({
      installationId: 'inst-1',
      fetchImpl: async () => {
        called = true;
        return new Response('', { status: 200 });
      },
    });
    expect(called).toBe(false);
    expect(again).toMatchObject({ ok: false, reason: 'unauthorized' });
  });

  it('429 按服务端给的 Retry-After 退避，到点前不再发请求', async () => {
    const outcome = await remote.fetchRemoteNotifications({
      installationId: 'inst-1',
      fetchImpl: async () => new Response('', { status: 429, headers: { 'Retry-After': '60' } }),
    });
    expect(outcome).toMatchObject({ ok: false, reason: 'rate-limited', retryAfterMs: 60_000 });
    let called = false;
    const again = await remote.fetchRemoteNotifications({
      installationId: 'inst-1',
      fetchImpl: async () => {
        called = true;
        return new Response('', { status: 200 });
      },
    });
    expect(called).toBe(false);
    expect(again).toMatchObject({ ok: false, reason: 'rate-limited' });
  });

  it('令牌明文不出现在源码里', () => {
    const source = readFileSync('src/main/notifications/remote.ts', 'utf8');
    expect(source).not.toContain(remote.remoteNotificationToken());
  });

  it('网络不通与 5xx 都按失败报，不抛异常', async () => {
    const failed = await remote.fetchRemoteNotifications({
      installationId: 'inst-1',
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED');
      },
    });
    expect(failed).toMatchObject({ ok: false, reason: 'network' });
    const server = await remote.fetchRemoteNotifications({
      installationId: 'inst-1',
      fetchImpl: async () => new Response('', { status: 500 }),
    });
    expect(server).toMatchObject({ ok: false, reason: 'server' });
  });
});

describe('落库', () => {
  it('同一 id 重复下发只覆盖不新增', () => {
    expect(remote.saveRemoteNotifications([item()])).toHaveLength(1);
    expect(remote.saveRemoteNotifications([item({ title: '改了标题' })])).toHaveLength(0);
    const rows = state.db!.prepare('SELECT title FROM remote_notifications').all();
    expect(rows).toEqual([{ title: '改了标题' }]);
  });

  it('最多留 500 条，超出的删最老的', () => {
    const many = Array.from({ length: 520 }, (_, index) =>
      item({
        id: `ntf_${index.toString(16).padStart(16, '0')}`,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
      }),
    );
    remote.saveRemoteNotifications(many);
    const count = state.db!.prepare('SELECT count(*) AS n FROM remote_notifications').get() as {
      n: number;
    };
    expect(count.n).toBe(500);
  });
});
