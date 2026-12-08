// 远端连接的恢复：重连退避有上限，进行中的请求等通道回来而不是直接失败。
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), getPath: () => process.cwd() },
}));

import {
  closeHelper,
  onHelperState,
  readyHelper,
  reconnectDelay,
  RECONNECT_MAX_MS,
  RECONNECT_MIN_MS,
  retryPause,
  setConnectorForTesting,
} from '../helper';

const token = 'test-token-0123456789';

/** 假 helper：只实现握手与心跳，别的都回空。 */
function fakeHelper() {
  const server: Server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url!, 'http://x');
    const json = (value: unknown) => {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(value));
    };
    if (url.pathname === '/v1/hello') return json({ protocol: 2, helperVersion: '0.3.0' });
    if (url.pathname === '/v1/heartbeat') return json({ ok: true });
    if (url.pathname === '/v1/fs/list')
      return json({ entries: [{ name: 'a.txt', directory: false, size: 1, modifiedAt: 0 }] });
    response.writeHead(404).end('{}');
  });
  return server;
}

const fakeTunnel = (): ChildProcess =>
  spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });

const target = { host: 'user@10.0.0.5', keyPath: null };
let helper: Server;
let tunnels: ChildProcess[];
let connects: number;

beforeEach(async () => {
  helper = fakeHelper();
  await new Promise<void>((resolve) => helper.listen(0, '127.0.0.1', resolve));
  const port = (helper.address() as AddressInfo).port;
  tunnels = [];
  connects = 0;
  setConnectorForTesting(async () => {
    connects += 1;
    const tunnel = fakeTunnel();
    tunnels.push(tunnel);
    return { endpoint: { port, token }, process: tunnel, home: '/home/u' };
  });
});

afterEach(async () => {
  closeHelper();
  setConnectorForTesting(null);
  for (const tunnel of tunnels) tunnel.kill();
  await new Promise<void>((resolve) => helper.close(() => resolve()));
});

const waitFor = async (check: () => boolean, timeoutMs = 5_000) => {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('等待超时');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

describe('重连退避', () => {
  it('翻倍并封顶 8 秒', () => {
    expect(reconnectDelay(0)).toBe(RECONNECT_MIN_MS);
    expect(reconnectDelay(1)).toBe(2_000);
    expect(reconnectDelay(2)).toBe(4_000);
    expect(reconnectDelay(3)).toBe(8_000);
    expect(reconnectDelay(9)).toBe(RECONNECT_MAX_MS);
  });

  it('重试之间的等待也翻倍，封顶 2 秒', () => {
    expect(retryPause(1)).toBe(250);
    expect(retryPause(2)).toBe(500);
    expect(retryPause(10)).toBe(2_000);
  });
});

describe('通道恢复', () => {
  it('隧道断后：状态先 reconnecting 再回来，进行中的请求等到通道回来', async () => {
    const session = await readyHelper(target);
    const seen: string[] = [];
    const stop = onHelperState((states) => seen.push(states[0]!.state));
    // 断隧道：请求要等新隧道，不能直接失败。
    helper.closeAllConnections();
    tunnels.at(-1)!.kill();
    const listing = session.list('/p');
    await waitFor(() => connects === 2);
    expect(await listing).toHaveLength(1);
    expect(seen).toContain('reconnecting');
    stop();
  });
});
