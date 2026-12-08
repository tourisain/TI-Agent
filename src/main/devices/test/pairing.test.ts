// 配对通道：正常配对、错码、窗口过期、次数上限、超长行。
import { connect } from 'node:net';
import { describe, expect, it } from 'vitest';

import { createIdentity } from '../identity';
import { pairAsGuest, startPairingServer } from '../pairing-protocol';

const host = createIdentity();
const guest = createIdentity();

describe('设备配对通道', () => {
  it('配对码正确时双方互认，并把对方公钥交给调用方保存', async () => {
    const paired: { name: string; publicKey: string; fingerprint: string }[] = [];
    const server = await startPairingServer({
      identity: host,
      code: '123456',
      onPaired: (device) => paired.push(device),
    });
    const peer = await pairAsGuest({
      host: '127.0.0.1',
      port: server.port,
      code: '123456',
      name: '书房那台',
      identity: guest,
    });
    expect(peer.fingerprint).toBe(host.fingerprint);
    expect(paired).toHaveLength(1);
    expect(paired[0]!.fingerprint).toBe(guest.fingerprint);
    expect(paired[0]!.name).toBe('书房那台');
    server.close();
  });

  it('配对码错误时对方不认，也不会记录任何设备', async () => {
    const paired: unknown[] = [];
    const server = await startPairingServer({
      identity: host,
      code: '123456',
      onPaired: (device) => paired.push(device),
    });
    await expect(
      pairAsGuest({
        host: '127.0.0.1',
        port: server.port,
        code: '000000',
        name: '冒名',
        identity: guest,
      }),
    ).rejects.toThrow('配对码不正确');
    expect(paired).toHaveLength(0);
    server.close();
  });

  it('窗口过期后端口关闭，连不上', async () => {
    const server = await startPairingServer({
      identity: host,
      code: '123456',
      onPaired: () => {},
      windowMs: 40,
    });
    await new Promise((resolve) => setTimeout(resolve, 120));
    await expect(
      pairAsGuest({
        host: '127.0.0.1',
        port: server.port,
        code: '123456',
        name: '来晚了',
        identity: guest,
        timeoutMs: 800,
      }),
    ).rejects.toThrow();
  });

  it('连续错码到上限后窗口直接作废', async () => {
    const server = await startPairingServer({
      identity: host,
      code: '123456',
      onPaired: () => {},
      maxAttempts: 2,
    });
    for (let index = 0; index < 2; index += 1) {
      await expect(
        pairAsGuest({
          host: '127.0.0.1',
          port: server.port,
          code: '999999',
          name: '撞码',
          identity: guest,
          timeoutMs: 800,
        }),
      ).rejects.toThrow();
    }
    await new Promise((resolve) => setTimeout(resolve, 60));
    await expect(
      pairAsGuest({
        host: '127.0.0.1',
        port: server.port,
        code: '123456',
        name: '正主',
        identity: guest,
        timeoutMs: 600,
      }),
    ).rejects.toThrow();
  });

  it('超长行直接断线，不为对端攒缓冲', async () => {
    const server = await startPairingServer({
      identity: host,
      code: '123456',
      onPaired: () => {},
    });
    const socket = connect({ host: '127.0.0.1', port: server.port });
    const closed = new Promise<void>((resolve) => socket.on('close', () => resolve()));
    await new Promise<void>((resolve) => socket.on('connect', () => resolve()));
    socket.write('x'.repeat(9000));
    await closed;
    server.close();
  });
});
