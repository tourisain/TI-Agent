/**
 * 设备身份与配对握手：两台同款客户端互连的最小可信基础。
 *
 * 为什么没有证书：设备之间没有 CA，也不想为自签证书引入依赖。Ed25519 长期公钥就是身份，
 * 指纹就是「证书」——配对时当面确认一次指纹，之后只认这把公钥。传输层用配对码派生的
 * 会话密钥加密（见 pairingKey），撤销授权 = 删掉那条公钥记录。
 *
 * 为什么配对码要过 KDF：6 位数字只有百万种可能，直接当密钥等于没有。scrypt + 随机盐
 * 把每次尝试变得昂贵，配对窗口限时且只允许有限次尝试（见 pairing.ts 的失败计数）。
 */
import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  randomInt,
  scryptSync,
  sign,
  timingSafeEqual,
  verify,
} from 'node:crypto';

export interface DeviceIdentity {
  /** PEM(spki)：给对端保存的那个「证书」。 */
  publicKey: string;
  /** PEM(pkcs8)：只留在本机，用于证明自己持有这把公钥。 */
  privateKey: string;
  /** 给人念的短指纹（sha256 前 16 位十六进制，四组）。 */
  fingerprint: string;
}

export function createIdentity(): DeviceIdentity {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  return {
    publicKey: publicPem,
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    fingerprint: fingerprintOf(publicPem),
  };
}

/** 指纹取公钥 DER 的 sha256：同一把公钥在任何机器上算出来都一样。 */
export function fingerprintOf(publicKeyPem: string): string {
  const der = createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' });
  const hex = createHash('sha256').update(der).digest('hex').slice(0, 16).toUpperCase();
  return (hex.match(/.{4}/g) ?? []).join('-');
}

/** 6 位数字配对码：均匀随机（randomInt 不用取模，避免偏差）。 */
export function pairingCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export function randomNonce(): string {
  return randomBytes(16).toString('hex');
}

/** 配对码 → 32 字节握手密钥。参数固定写在代码里：两边必须算得一模一样。 */
export function pairingKey(code: string, saltHex: string): Buffer {
  const salt = Buffer.from(saltHex, 'hex');
  if (salt.length < 16) throw new Error('配对盐太短');
  return scryptSync(code, salt, 32, { N: 1 << 14, r: 8, p: 1 });
}

/**
 * 握手记录的规范串：谁的键、谁的一次性随机数、盐。
 *
 * 两个公钥与两个随机数都必须进签名/校验值，否则中间人可以只替换一侧的键。
 */
export function handshakeTranscript(input: {
  hostPublicKey: string;
  guestPublicKey: string;
  hostNonce: string;
  guestNonce: string;
  saltHex: string;
}): string {
  return [
    'ti-agent-device-pairing-v1',
    input.saltHex,
    input.hostNonce,
    input.guestNonce,
    createHash('sha256').update(input.hostPublicKey).digest('hex'),
    createHash('sha256').update(input.guestPublicKey).digest('hex'),
  ].join('\n');
}

/** 用握手密钥签一份证明：持有配对码的人才算得出来。 */
export function pairingProof(key: Buffer, transcript: string): string {
  return createHash('sha256').update(key).update(transcript).digest('hex');
}

export function sameProof(left: string, right: string): boolean {
  const a = Buffer.from(left, 'hex');
  const b = Buffer.from(right, 'hex');
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

/** 证明自己持有这把私钥（配对后每次连接都要过这一关，防止指纹记录被复用）。 */
export function signChallenge(identity: DeviceIdentity, challenge: string): string {
  return sign(null, Buffer.from(challenge, 'utf8'), identity.privateKey).toString('base64');
}

export function verifyChallenge(
  publicKeyPem: string,
  challenge: string,
  signature: string,
): boolean {
  try {
    return verify(
      null,
      Buffer.from(challenge, 'utf8'),
      createPublicKey(publicKeyPem),
      Buffer.from(signature, 'base64'),
    );
  } catch {
    // 公钥或签名是坏数据：当作验证失败，不要把解析异常抛给调用方。
    return false;
  }
}
