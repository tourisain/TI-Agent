/**
 * 已配对设备与自身的身份密钥。
 *
 * 写进 safeStorage 加密的那份存储（与模型密钥同一套）：设备公钥就是授权凭证，
 * 不能以明文躺在 SQLite 里。撤销 = 删掉记录，之后该公钥的挑战签名一律拒绝。
 */
import { randomUUID } from 'node:crypto';
import { loadSealedJson, saveSealedJson, sealedRoot } from '../sealed-store';
import { createIdentity, fingerprintOf, type DeviceIdentity } from './identity';

export interface PairedDevice {
  id: string;
  /** 对端自报的名字，只用于显示（已截断与去控制字符）。 */
  name: string;
  publicKey: string;
  fingerprint: string;
  pairedAt: number;
  lastSeenAt: number | null;
}

interface DevicesFile {
  identity: DeviceIdentity;
  devices: PairedDevice[];
}

let cache: DevicesFile | null = null;

function load(): DevicesFile {
  if (cache) return cache;
  const stored = loadSealedJson<DevicesFile>(sealedRoot(), 'devices');
  if (stored?.identity?.publicKey && Array.isArray(stored.devices)) {
    cache = { identity: stored.identity, devices: stored.devices };
    return cache;
  }
  cache = { identity: createIdentity(), devices: [] };
  flush();
  return cache;
}

function flush(): void {
  if (!cache) return;
  saveSealedJson(sealedRoot(), 'devices', cache);
}

export function deviceIdentity(): DeviceIdentity {
  return load().identity;
}

export function listPairedDevices(): PairedDevice[] {
  // 最近配对的排在前面：撤销错误的设备时不用找。
  return [...load().devices].sort((left, right) => right.pairedAt - left.pairedAt);
}

/** 这个公钥是否是已授权设备：指纹即身份，改一个字节都算另一台设备。 */
export function isPairedPublicKey(publicKey: string): boolean {
  const fingerprint = fingerprintOf(publicKey);
  return load().devices.some((device) => device.fingerprint === fingerprint);
}

/** 记录一台设备；同一把公钥再次配对只更新名字与时间，不重复占位。 */
export function addPairedDevice(input: { name: string; publicKey: string }): PairedDevice {
  const file = load();
  const fingerprint = fingerprintOf(input.publicKey);
  const name = cleanName(input.name);
  const existing = file.devices.find((device) => device.fingerprint === fingerprint);
  if (existing) {
    existing.name = name || existing.name;
    existing.publicKey = input.publicKey;
    existing.lastSeenAt = Date.now();
    flush();
    return existing;
  }
  const device: PairedDevice = {
    id: randomUUID(),
    name,
    publicKey: input.publicKey,
    fingerprint,
    pairedAt: Date.now(),
    lastSeenAt: null,
  };
  file.devices.push(device);
  flush();
  return device;
}

export function removePairedDevice(id: string): void {
  const file = load();
  const next = file.devices.filter((device) => device.id !== id);
  if (next.length === file.devices.length) return;
  file.devices = next;
  flush();
}

export function touchPairedDevice(fingerprint: string): void {
  const device = load().devices.find((item) => item.fingerprint === fingerprint);
  if (!device) return;
  device.lastSeenAt = Date.now();
  flush();
}

/** 名字是外部输入：去掉控制字符（免得把终端/界面搞乱）并截断到 40 字。 */
function cleanName(raw: string): string {
  return [...String(raw ?? '')]
    .filter((char) => char.charCodeAt(0) >= 0x20 && char.charCodeAt(0) !== 0x7f)
    .join('')
    .trim()
    .slice(0, 40);
}
