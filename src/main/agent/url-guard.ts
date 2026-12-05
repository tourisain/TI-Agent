// web_fetch 的出站边界：只允许公网的 http/https，端口限 80/443。
// 主机名先解析再判定，解析结果里有任何非公网地址就整条拒绝；
// 每一跳重定向都重新解析，避免「首跳公网、次跳内网」的绕过。
import { BlockList, isIP } from 'node:net';
import { lookup } from 'node:dns/promises';

const ALLOWED_PORTS = new Set(['', '80', '443']);

// 本机、私网、链路本地、CGNAT、组播、保留与文档地址段：这些地址不承载公网内容。
const BLOCKED_IPV4: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];
const BLOCKED_IPV6: [string, number][] = [
  ['::', 128],
  ['::1', 128],
  // NAT64 转换段。IPv4 映射段（::ffff:0:0/96）不单列：BlockList 会把 IPv4 归一化成
  // ::ffff:a.b.c.d 再比对，上面的 IPv4 网段已经覆盖映射地址。
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
];

const blocked = new BlockList();
for (const [network, prefix] of BLOCKED_IPV4) blocked.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of BLOCKED_IPV6) blocked.addSubnet(network, prefix, 'ipv6');

function isBlockedAddress(address: string): boolean {
  const type = isIP(address);
  if (type === 4) return blocked.check(address, 'ipv4');
  if (type === 6) return blocked.check(address, 'ipv6');
  return true;
}

/**
 * 校验并返回可抓取的地址：协议只允许 http/https，端口只允许 80/443，
 * 主机名解析后必须全是公网地址。
 * shortcut: 解析与连接之间没有把 IP 钉死，理论上留有一次 DNS 重绑的窗口；
 *           当 web_fetch 的输入来自不可信来源时，改用带固定 IP 的连接方式。
 */
export async function publicHost(raw: string): Promise<void> {
  // IPv6 字面量可能带方括号。
  const host = raw.trim().replace(/^\[|\]$/g, '');
  if (!host) throw new Error('没有可判定的主机名');
  if (isIP(host)) {
    if (isBlockedAddress(host)) throw new Error(`地址不在允许抓取的公网范围：${host}`);
    return;
  }
  let addresses: { address: string }[];
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    throw new Error(`域名解析失败：${host}`);
  }
  if (addresses.length === 0) throw new Error(`域名解析失败：${host}`);
  // 任一解析结果落在非公网段就整条拒绝：多地址应答是绕过单地址检查的常见手法。
  for (const { address } of addresses) {
    if (isBlockedAddress(address)) throw new Error(`域名解析到非公网地址，已拒绝：${host}`);
  }
}

export async function publicUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error('不是有效的 URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('只支持 http(s) 地址');
  if (!ALLOWED_PORTS.has(url.port)) throw new Error('只允许 80 与 443 端口');
  await publicHost(url.hostname);
  return url;
}
