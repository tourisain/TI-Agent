/**
 * 设备连接的对外面：本机指纹、配对窗口、作为被邀请方去配对、撤销授权。
 *
 * 配对窗口一次只能开一个；开始新的会先关掉旧的（避免同时存在两个可用配对码）。
 */
import type {
  DevicePairingView,
  DeviceSummaryView,
  PairedDeviceView,
} from '../../shared/capabilities';
import { pairingCode } from './identity';
import { pairAsGuest, startPairingServer, type PairingServer } from './pairing-protocol';
import {
  addPairedDevice,
  deviceIdentity,
  listPairedDevices,
  removePairedDevice,
  type PairedDevice,
} from './store';

const PAIRING_WINDOW_MS = 5 * 60_000;

let active: { server: PairingServer; code: string; expiresAt: number } | null = null;

function toView(device: PairedDevice): PairedDeviceView {
  return {
    id: device.id,
    name: device.name,
    fingerprint: device.fingerprint,
    pairedAt: device.pairedAt,
    lastSeenAt: device.lastSeenAt,
  };
}

export function deviceSummary(): DeviceSummaryView {
  return {
    fingerprint: deviceIdentity().fingerprint,
    devices: listPairedDevices().map(toView),
  };
}

export async function startDevicePairing(): Promise<DevicePairingView> {
  await stopDevicePairing();
  const identity = deviceIdentity();
  const code = pairingCode();
  const expiresAt = Date.now() + PAIRING_WINDOW_MS;
  const server = await startPairingServer({
    identity,
    code,
    windowMs: PAIRING_WINDOW_MS,
    onPaired: (guest) => {
      addPairedDevice({ name: guest.name, publicKey: guest.publicKey });
    },
  });
  active = { server, code, expiresAt };
  return { fingerprint: identity.fingerprint, code, port: server.port, expiresAt };
}

export async function stopDevicePairing(): Promise<void> {
  if (!active) return;
  active.server.close();
  active = null;
}

export async function pairDevice(input: {
  host: string;
  port: number;
  code: string;
  name: string;
}): Promise<PairedDeviceView> {
  const host = String(input.host ?? '').trim();
  const code = String(input.code ?? '').trim();
  const name = String(input.name ?? '').trim() || '另一台电脑';
  const port = Number(input.port);
  if (!host || host.length > 200) throw new Error('对方地址不合法');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('端口不合法');
  if (!/^\d{6}$/.test(code)) throw new Error('配对码是 6 位数字');
  const peer = await pairAsGuest({ host, port, code, name, identity: deviceIdentity() });
  return toView(addPairedDevice({ name, publicKey: peer.publicKey }));
}

export function revokeDevice(id: string): PairedDeviceView[] {
  removePairedDevice(String(id));
  return listPairedDevices().map(toView);
}
