// 设备身份与配对握手：指纹、配对码派生、证明与挑战签名。
import { describe, expect, it } from 'vitest';

import {
  createIdentity,
  fingerprintOf,
  handshakeTranscript,
  pairingCode,
  pairingKey,
  pairingProof,
  randomNonce,
  sameProof,
  signChallenge,
  verifyChallenge,
} from '../identity';

const salt = randomNonce();

describe('设备身份', () => {
  it('指纹由公钥算出，同一把公钥处处一致', () => {
    const identity = createIdentity();
    expect(identity.fingerprint).toBe(fingerprintOf(identity.publicKey));
    expect(identity.fingerprint).toMatch(/^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);
  });

  it('挑战签名只认自己的私钥：换一把公钥就验不过', () => {
    const mine = createIdentity();
    const other = createIdentity();
    const challenge = randomNonce();
    const signature = signChallenge(mine, challenge);
    expect(verifyChallenge(mine.publicKey, challenge, signature)).toBe(true);
    expect(verifyChallenge(other.publicKey, challenge, signature)).toBe(false);
    expect(verifyChallenge(mine.publicKey, randomNonce(), signature)).toBe(false);
  });

  it('坏数据当作验证失败，不抛异常', () => {
    expect(verifyChallenge('not a pem', 'c', 'bm90IGEgc2ln')).toBe(false);
    expect(verifyChallenge(createIdentity().publicKey, 'c', '!!!')).toBe(false);
  });
});

describe('配对码与握手密钥', () => {
  it('配对码是 6 位数字', () => {
    for (let index = 0; index < 20; index += 1) expect(pairingCode()).toMatch(/^\d{6}$/);
  });

  it('同一个码加同一个盐算出的密钥相同，换码就不同', () => {
    const a = pairingKey('123456', salt);
    expect(a.equals(pairingKey('123456', salt))).toBe(true);
    expect(a.equals(pairingKey('123457', salt))).toBe(false);
    expect(a.equals(pairingKey('123456', randomNonce()))).toBe(false);
    expect(a.length).toBe(32);
  });

  it('盐太短直接拒绝，免得把 KDF 削弱到没意义', () => {
    expect(() => pairingKey('123456', 'ab')).toThrow();
  });
});

describe('握手记录与证明', () => {
  const host = createIdentity();
  const guest = createIdentity();
  const base = {
    hostPublicKey: host.publicKey,
    guestPublicKey: guest.publicKey,
    hostNonce: randomNonce(),
    guestNonce: randomNonce(),
    saltHex: salt,
  };

  it('两端算出的证明一致：都持有配对码', () => {
    const transcript = handshakeTranscript(base);
    const fromHost = pairingProof(pairingKey('123456', salt), transcript);
    const fromGuest = pairingProof(pairingKey('123456', salt), transcript);
    expect(sameProof(fromHost, fromGuest)).toBe(true);
  });

  it('换掉任一方的公钥或随机数，证明就对不上（防中间人换键）', () => {
    const key = pairingKey('123456', salt);
    const good = pairingProof(key, handshakeTranscript(base));
    const swappedKey = pairingProof(
      key,
      handshakeTranscript({ ...base, hostPublicKey: createIdentity().publicKey }),
    );
    const swappedNonce = pairingProof(
      key,
      handshakeTranscript({ ...base, guestNonce: randomNonce() }),
    );
    expect(sameProof(good, swappedKey)).toBe(false);
    expect(sameProof(good, swappedNonce)).toBe(false);
  });

  it('配对码不对时证明不同', () => {
    const transcript = handshakeTranscript(base);
    expect(
      sameProof(
        pairingProof(pairingKey('123456', salt), transcript),
        pairingProof(pairingKey('654321', salt), transcript),
      ),
    ).toBe(false);
  });

  it('长度不同或非十六进制一律判否', () => {
    expect(sameProof('', '')).toBe(false);
    expect(sameProof('abcd', 'abcdef')).toBe(false);
    expect(sameProof('zz', 'zz')).toBe(false);
  });
});
