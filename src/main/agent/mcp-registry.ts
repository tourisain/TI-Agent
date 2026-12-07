/**
 * MCP registry：官方维护的服务器目录（registry.modelcontextprotocol.io）。
 *
 * 用途：设置页里「从 registry 搜索并添加」—— 用户不用照着文档抄命令与参数。
 * 只读公开目录，不带任何本机信息；离线模式下直接拒绝（联网的事让用户自己开）。
 */
import type { McpRegistryEntry, McpTransportType } from '../../shared/capabilities';
import { offlineMode } from './offline';

const REGISTRY_BASE = 'https://registry.modelcontextprotocol.io/v0.1/servers';
/** 一次搜多少条：设置页一屏放得下的量。 */
const SEARCH_LIMIT = 20;
/** 目录慢就让用户重试，别一直转圈。 */
const TIMEOUT_MS = 15_000;

/** registry 里的服务器条目（只写用得到的字段，其余忽略）。 */
interface RegistryServer {
  name?: string;
  title?: string;
  description?: string;
  version?: string;
  websiteUrl?: string;
  packages?: RegistryPackage[];
  remotes?: { type?: string; url?: string }[];
}

/** 一个可安装的包（npm / pypi / docker 的启动方式）。 */
interface RegistryPackage {
  registryType?: string;
  identifier?: string;
  runtimeHint?: string;
  runtimeArguments?: { value?: string }[];
  environmentVariables?: { name?: string; isRequired?: boolean }[];
}

/** registry 的一行（含发布状态；isLatest 为假的是旧版本）。 */
interface RegistryRow {
  server?: RegistryServer;
  _meta?: { 'io.modelcontextprotocol.registry/official'?: { isLatest?: boolean } };
}

/**
 * 包 → 我们能用的连接配置。
 *
 * 认 npm / pypi / docker 三种：它们的启动命令不一样，写错一条就装不上。
 * 别的注册表先不接 —— 与其给一条连不上的配置，不如不给。
 */
function fromPackage(pkg: RegistryPackage): {
  type: McpTransportType;
  command: string;
  args: string[];
  env: { name: string; required: boolean }[];
} | null {
  const identifier = pkg.identifier?.trim();
  if (!identifier) return null;
  const hint = pkg.runtimeHint?.trim().toLowerCase();
  const extra = (pkg.runtimeArguments ?? []).map((arg) => arg.value ?? '').filter(Boolean);
  const env = (pkg.environmentVariables ?? [])
    .filter((item) => item.name)
    .map((item) => ({ name: item.name!, required: item.isRequired === true }));
  const kind = pkg.registryType?.toLowerCase();
  if (kind === 'npm')
    return { type: 'stdio', command: hint || 'npx', args: [...extra, identifier], env };
  if (kind === 'pypi')
    return { type: 'stdio', command: hint || 'uvx', args: [...extra, identifier], env };
  if (kind === 'docker' || kind === 'oci')
    return {
      type: 'stdio',
      command: 'docker',
      args: ['run', '-i', '--rm', ...extra, identifier],
      env,
    };
  return null;
}

/** 建议的本地名称：取 registry 名字的后一段，非法字符换成连字符（名字不能有空格与斜杠）。 */
function suggestedName(fullName: string): string {
  const tail = fullName.split('/').pop() ?? fullName;
  return tail
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/**
 * 一条 registry 结果 → 我们要的形状。
 *
 * 同一台服务器常常既有本地包也有远程地址：优先给本地包 —— 本地跑的东西数据不出机器。
 * 只有远程地址时才给 http 条目。
 */
function toEntry(row: RegistryRow): McpRegistryEntry | null {
  const server = row.server;
  if (!server?.name) return null;
  // 旧版本不列：目录里同一台服务器常有多个版本，只留最新。
  if (row._meta?.['io.modelcontextprotocol.registry/official']?.isLatest === false) return null;
  const base = {
    name: server.name,
    suggestedName: suggestedName(server.name),
    ...(server.title ? { title: server.title } : {}),
    ...(server.description ? { description: server.description } : {}),
    ...(server.version ? { version: server.version } : {}),
    ...(server.websiteUrl ? { homepage: server.websiteUrl } : {}),
  };
  const pkg = (server.packages ?? []).map(fromPackage).find((item) => item !== null);
  if (pkg) return { ...base, ...pkg };
  const remote = (server.remotes ?? []).find((item) => item.url && item.type === 'streamable-http');
  return remote?.url ? { ...base, type: 'http', url: remote.url } : null;
}

/** 在 registry 里搜服务器。离线模式下拒绝：联网的事不替用户决定。 */
export async function searchMcpRegistry(query: string): Promise<McpRegistryEntry[]> {
  if (offlineMode()) throw new Error('离线模式：不能访问 MCP registry');
  const term = query.trim();
  const url = `${REGISTRY_BASE}?limit=${SEARCH_LIMIT}${term ? `&search=${encodeURIComponent(term)}` : ''}`;
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`MCP registry 搜索失败（${response.status}）`);
  const body = (await response.json()) as { servers?: RegistryRow[] };
  return (body.servers ?? [])
    .map(toEntry)
    .filter((entry): entry is McpRegistryEntry => entry !== null);
}
