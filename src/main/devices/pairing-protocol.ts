/**
 * 设备配对通道：局域网 TCP + 逐行 JSON，配对码只用于派生证明，绝不上线。
 *
 * 安全约束（都是刻意的，不要为了省事放松）：
 * - 配对窗口默认 5 分钟、最多 5 次失败，任意一次成功后监听立即关闭 —— 单次使用。
 * - 握手记录绑定双方公钥与两个一次性随机数，两边各自出证明：换键、换随机数、重放旧包都对不上。
 * - 证明用常量时间比较；单行上限 4 KB，连接空闲 15 秒即断（不为对端无限攒缓冲）。
 * - 成功后派生密钥填零：配对码派生出的密钥没有再用的理由。
 */
import { createServer, connect, type Server, type Socket } from 'node:net';
import {
  fingerprintOf,
  handshakeTranscript,
  pairingKey,
  pairingProof,
  randomNonce,
  sameProof,
} from './identity';

export interface PairKeys {
  publicKey: string;
  privateKey: string;
}

const LINE_LIMIT = 4 * 1024;
const IDLE_TIMEOUT_MS = 15_000;
const DEFAULT_WINDOW_MS = 5 * 60_000;
const DEFAULT_MAX_ATTEMPTS = 5;

function send(socket: Socket, message: Record<string, unknown>): void {
  socket.write(JSON.stringify(message) + '\n');
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** 逐行读 JSON：单行超限、解析失败、非对象一律交给 fail（调用方负责断线计数）。 */
function onLines(
  socket: Socket,
  handler: (message: Record<string, unknown>) => void,
  fail: () => void,
): void {
  let buffer = '';
  socket.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8');
    if (buffer.length > LINE_LIMIT) {
      fail();
      return;
    }
    let index = buffer.indexOf('\n');
    while (index >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      index = buffer.indexOf('\n');
      if (!line.trim()) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        fail();
        return;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        fail();
        return;
      }
      handler(parsed as Record<string, unknown>);
    }
  });
}

export interface PairingServer {
  port: number;
  close: () => void;
}

/** 开配对窗口：返回端口给界面显示；调用方负责显示配对码。 */
export async function startPairingServer(input: {
  identity: PairKeys;
  code: string;
  onPaired: (guest: { name: string; publicKey: string; fingerprint: string }) => void;
  windowMs?: number;
  maxAttempts?: number;
}): Promise<PairingServer> {
  const salt = randomNonce();
  const hostNonce = randomNonce();
  const key = pairingKey(input.code, salt);
  const windowMs = input.windowMs ?? DEFAULT_WINDOW_MS;
  const maxAttempts = input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  let attempts = 0;
  let busy = false;
  let closed = false;
  let server: Server | null = null;

  const close = () => {
    if (closed) return;
    closed = true;
    key.fill(0);
    server?.close();
  };

  server = createServer((socket) => {
    if (closed) {
      socket.destroy();
      return;
    }
    // 连接建立即计一次尝试（先计数再判忙）：并发连接也要收钱，
    // 否则攻击者开一堆连接就能绕过上限并行试码。
    attempts += 1;
    if (attempts > maxAttempts) {
      socket.destroy();
      close();
      return;
    }
    // 一次只谈一个：把爆破串行化。
    if (busy) {
      socket.destroy();
      return;
    }
    busy = true;
    socket.setTimeout(IDLE_TIMEOUT_MS, () => socket.destroy());
    socket.on('error', () => socket.destroy());
    const fail = () => socket.destroy();
    socket.on('close', () => {
      busy = false;
      if (attempts >= maxAttempts) close();
    });

    let stage: 'hello' | 'confirm' = 'hello';
    let transcript = '';
    onLines(
      socket,
      (message) => {
        if (stage === 'hello') {
          const guestPublicKey = text(message.publicKey);
          const guestNonce = text(message.nonce);
          if (message.t !== 'hello' || !guestPublicKey || guestNonce.length !== 32) {
            fail();
            return;
          }
          try {
            fingerprintOf(guestPublicKey);
          } catch {
            fail();
            return;
          }
          transcript = handshakeTranscript({
            hostPublicKey: input.identity.publicKey,
            guestPublicKey,
            hostNonce,
            guestNonce,
            saltHex: salt,
          });
          stage = 'confirm';
          (socket as Socket & { guest?: { name: string; publicKey: string } }).guest = {
            name: text(message.name),
            publicKey: guestPublicKey,
          };
          send(socket, {
            t: 'challenge',
            publicKey: input.identity.publicKey,
            nonce: hostNonce,
            salt,
            proof: pairingProof(key, transcript),
          });
          return;
        }
        const guest = (socket as Socket & { guest?: { name: string; publicKey: string } }).guest;
        if (
          !guest ||
          message.t !== 'confirm' ||
          !sameProof(pairingProof(key, transcript), text(message.proof))
        ) {
          fail();
          return;
        }
        input.onPaired({
          name: guest.name,
          publicKey: guest.publicKey,
          fingerprint: fingerprintOf(guest.publicKey),
        });
        send(socket, { t: 'paired' });
        socket.end();
        close();
      },
      fail,
    );
  });

  const port = await new Promise<number>((resolve, reject) => {
    server?.once('error', reject);
    // 绑所有网卡：配对本来就要跨机器；窗口短、有码、有次数上限。
    server?.listen(0, '0.0.0.0', () => {
      const address = server?.address();
      if (address && typeof address === 'object') resolve(address.port);
      else reject(new Error('配对端口分配失败'));
    });
  });
  const timer = setTimeout(close, windowMs);
  timer.unref();
  return {
    port,
    close: () => {
      clearTimeout(timer);
      close();
    },
  };
}

/** 作为被邀请方去配对：校验对方证明后才发送自己的证明。 */
export async function pairAsGuest(input: {
  host: string;
  port: number;
  code: string;
  name: string;
  identity: PairKeys;
  timeoutMs?: number;
}): Promise<{ publicKey: string; fingerprint: string }> {
  const timeoutMs = input.timeoutMs ?? IDLE_TIMEOUT_MS;
  const guestNonce = randomNonce();
  return new Promise((resolve, reject) => {
    const socket = connect({ host: input.host, port: input.port });
    let key: Buffer | null = null;
    let settled = false;
    const finish = (error: Error | null, value?: { publicKey: string; fingerprint: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      key?.fill(0);
      socket.destroy();
      if (error) reject(error);
      else resolve(value as { publicKey: string; fingerprint: string });
    };
    const timer = setTimeout(() => finish(new Error('配对超时')), timeoutMs);
    socket.on('error', () => finish(new Error('连不上对方设备')));
    // 对方中途断开（错码后正常行为）：立即失败，不必等到超时。
    socket.on('close', () => finish(new Error('对方断开了连接')));
    socket.on('connect', () => {
      send(socket, {
        t: 'hello',
        name: input.name,
        publicKey: input.identity.publicKey,
        nonce: guestNonce,
      });
    });
    let stage: 'challenge' | 'paired' = 'challenge';
    let transcript = '';
    let hostPublicKey = '';
    onLines(
      socket,
      (message) => {
        if (stage === 'challenge') {
          hostPublicKey = text(message.publicKey);
          const hostNonce = text(message.nonce);
          const salt = text(message.salt);
          if (message.t !== 'challenge' || !hostPublicKey || hostNonce.length !== 32) {
            finish(new Error('对方返回的握手数据不完整'));
            return;
          }
          try {
            key = pairingKey(input.code, salt);
          } catch {
            finish(new Error('对方返回的握手数据不完整'));
            return;
          }
          transcript = handshakeTranscript({
            hostPublicKey,
            guestPublicKey: input.identity.publicKey,
            hostNonce,
            guestNonce,
            saltHex: salt,
          });
          if (!sameProof(pairingProof(key, transcript), text(message.proof))) {
            finish(new Error('配对码不正确'));
            return;
          }
          stage = 'paired';
          send(socket, { t: 'confirm', proof: pairingProof(key, transcript) });
          return;
        }
        if (message.t !== 'paired') {
          finish(new Error('对方没有确认配对'));
          return;
        }
        finish(null, { publicKey: hostPublicKey, fingerprint: fingerprintOf(hostPublicKey) });
      },
      () => finish(new Error('对方返回了无法解析的数据')),
    );
  });
}
