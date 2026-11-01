import { describe, expect, it, vi } from 'vitest';
import { publicUrl } from '../url-guard';

const dns = vi.hoisted(() => ({
  lookup: vi.fn(async (_hostname: string) => [{ address: '93.184.216.34', family: 4 }]),
}));
vi.mock('node:dns/promises', () => ({ lookup: dns.lookup }));

describe('web_fetch 的出站边界', () => {
  it('允许公网地址与默认端口', async () => {
    await expect(publicUrl('https://example.com/a')).resolves.toMatchObject({
      protocol: 'https:',
      hostname: 'example.com',
    });
    await expect(publicUrl('http://example.com:80/a')).resolves.toBeTruthy();
    await expect(publicUrl('https://example.com:443/a')).resolves.toBeTruthy();
  });

  it('拒绝非 http(s) 协议', async () => {
    for (const url of ['file:///C:/secret', 'ftp://example.com/x', 'gopher://example.com']) {
      await expect(publicUrl(url)).rejects.toThrow('只支持 http(s) 地址');
    }
    await expect(publicUrl('不是 URL')).rejects.toThrow('不是有效的 URL');
  });

  it('拒绝 80 与 443 以外的端口', async () => {
    for (const url of [
      'http://example.com:8080/',
      'http://127.0.0.1:8080/admin',
      'http://example.com:22/',
      'http://example.com:6379/',
      'https://example.com:444/',
    ]) {
      await expect(publicUrl(url)).rejects.toThrow('只允许 80 与 443 端口');
    }
  });

  it('拒绝本机、私网与链路本地地址字面量', async () => {
    const blocked = [
      'http://127.0.0.1/',
      'http://10.0.0.5/',
      'http://172.16.3.4/',
      'http://192.168.1.1/',
      'http://169.254.169.254/',
      'http://[::1]/',
      'http://[::ffff:127.0.0.1]/',
      'http://[fc00::1]/',
      'http://[fe80::1]/',
    ];
    for (const url of blocked) {
      await expect(publicUrl(url)).rejects.toThrow('不在允许抓取的公网范围');
    }
  });

  it('允许公网地址字面量', async () => {
    await expect(publicUrl('https://8.8.8.8/')).resolves.toBeTruthy();
    await expect(publicUrl('https://[2606:4700:4700::1111]/')).resolves.toBeTruthy();
  });

  it('拒绝解析到私网地址的主机名', async () => {
    dns.lookup.mockImplementationOnce(async () => [{ address: '192.168.1.10', family: 4 }]);
    await expect(publicUrl('https://internal.example/')).rejects.toThrow(
      '域名解析到非公网地址，已拒绝',
    );
  });

  it('解析结果里混有私网地址时整条拒绝', async () => {
    dns.lookup.mockImplementationOnce(async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ]);
    await expect(publicUrl('https://mixed.example/')).rejects.toThrow(
      '域名解析到非公网地址，已拒绝',
    );
  });

  it('域名解析失败时明确报错', async () => {
    dns.lookup.mockImplementationOnce(async () => {
      throw new Error('ENOTFOUND');
    });
    await expect(publicUrl('https://missing.example/')).rejects.toThrow('域名解析失败');
  });
});
