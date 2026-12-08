// 驱动首装的校验逻辑：钉死的产物、哈希、签名判定、可执行文件定位。
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => 'C:/ti-data' } }));
vi.mock('../../settings/prefs', () => ({ readSetting: () => undefined, writeSetting: () => {} }));

import {
  DRIVER_PUBLISHER,
  DRIVER_VERSION,
  assetFor,
  downloadUrl,
  driverStatus,
  findExecutable,
  isPublisherSubject,
  parseSignature,
  sha256Of,
} from '../computer-use-install';

describe('钉死的产物', () => {
  it('每个支持平台的产物名与哈希都在', () => {
    for (const target of [
      'win32-x64',
      'win32-arm64',
      'darwin-arm64',
      'darwin-x64',
      'linux-x64',
      'linux-arm64',
    ]) {
      const [platform, arch] = target.split('-');
      const asset = assetFor(platform!, arch!);
      expect(asset, target).not.toBeNull();
      expect(asset!.name).toContain(DRIVER_VERSION);
      expect(asset!.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('没有钉死基准的平台不自动装', () => {
    expect(assetFor('freebsd', 'x64')).toBeNull();
    expect(assetFor('win32', 'ia32')).toBeNull();
  });

  it('下载地址带着钉死的版本与产物名', () => {
    const asset = assetFor('win32', 'x64')!;
    const url = downloadUrl(asset);
    expect(url).toContain(
      'github.com/trycua/cua/releases/download/cua-driver-rs-v' + DRIVER_VERSION + '/',
    );
    expect(url.endsWith(asset.name)).toBe(true);
  });
});

describe('sha256Of', () => {
  it('与标准向量一致', () => {
    expect(sha256Of(Buffer.from('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('签名判定', () => {
  it('解析 Authenticode 的 JSON', () => {
    expect(parseSignature('{"Status":"Valid","Subject":"CN=Cua AI, Inc."}')).toEqual({
      status: 'Valid',
      subject: 'CN=Cua AI, Inc.',
    });
  });

  it('Status 是数字时按枚举取值（ConvertTo-Json 会把 Valid 输出成 0）', () => {
    expect(parseSignature('{"Status":0,"Subject":"CN=Cua AI, Inc."}')).toEqual({
      status: 'Valid',
      subject: 'CN=Cua AI, Inc.',
    });
    expect(parseSignature('{"Status":2}')).toBeNull();
  });

  it('读不出或格式不对时返回 null（宁可放弃安装）', () => {
    expect(parseSignature('')).toBeNull();
    expect(parseSignature('not json')).toBeNull();
    expect(parseSignature('{"Subject":"x"}')).toBeNull();
  });

  it('只认官方发布者主体', () => {
    expect(isPublisherSubject('CN="Cua AI, Inc.", O="Cua AI, Inc."')).toBe(true);
    expect(isPublisherSubject('CN=Someone Else')).toBe(false);
    expect(isPublisherSubject('')).toBe(false);
    expect(DRIVER_PUBLISHER).toBe('Cua AI, Inc.');
  });
});

describe('findExecutable', () => {
  it('压缩包里多套一层目录也能找到', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ti-cua-'));
    const nested = join(dir, 'cua-driver-rs-' + DRIVER_VERSION);
    mkdirSync(nested, { recursive: true });
    const name = process.platform === 'win32' ? 'cua-driver.exe' : 'cua-driver';
    writeFileSync(join(nested, name), 'bin');
    expect(findExecutable(dir)).toBe(join(nested, name));
  });

  it('找不到就返回 null', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ti-cua-empty-'));
    expect(findExecutable(dir)).toBeNull();
    expect(findExecutable(join(dir, 'missing'))).toBeNull();
  });
});

describe('driverStatus', () => {
  it('没装时说没装，并说明这个平台能不能自动装', () => {
    const status = driverStatus();
    expect(status.installed).toBe(false);
    expect(status.executable).toBeNull();
    expect(status.supported).toBe(assetFor(process.platform, process.arch) !== null);
  });
});
