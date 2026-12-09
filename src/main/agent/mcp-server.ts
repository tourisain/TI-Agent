/**
 * 本机 MCP 服务：让别的 Agent 把 TI Agent 的能力当工具调。
 *
 * 传输用 MCP 的 HTTP 形态（JSON-RPC over `POST /mcp`）：只绑 127.0.0.1，
 * 每次请求带令牌。stdio 那头用一个桥接脚本转发 —— 脚本与配置随应用写进 userData，
 * 别的 MCP 客户端按那份配置启动它即可（很多客户端只认 stdio）。
 *
 * 对外暴露的能力一律在「工作区」权限档下跑：能改工作区里的文件，不能出工作区、不发外网。
 * 授权询问按「始终」处理 —— 外部调用时没人能点「同意」，问就是挂住。
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { app } from 'electron';
import type { McpServerStatus } from '../../shared/settings';
import { askSession, newScheduledSession } from './session';
import { writeApprovalMode } from './approval';
import { repoIndex, searchIndex } from './repo-index';
import { getWorkspaceState, linkProjectFolder } from '../workspace/api';
import { getDatabase } from '../database';

/** MCP 协议版本：客户端在 initialize 里报自己的版本，我们回同一个（认得的版本）。 */
const SUPPORTED_PROTOCOLS = ['2025-06-18', '2025-03-26'];

/**
 * 无状态协议版本（2026-07-28）：不再有 initialize 握手，每个请求自己带身份。
 *
 * 旧客户端照旧能用 —— 一端两版是规范允许的，协商发生在连接开始时。
 */
const STATELESS_PROTOCOL = '2026-07-28';

/** 认得的全部版本（initialize 里报这些就照回）。 */
const KNOWN_PROTOCOLS = [STATELESS_PROTOCOL, ...SUPPORTED_PROTOCOLS];

/** 列表结果可缓存多久（毫秒）：工具清单在本进程内不变，给客户端一个明确的缓存期。 */
const LIST_TTL_MS = 300_000;

/** 协议版本在 _meta 里的键名（键带命名空间，别人的键不归我们管）。 */
const META_PROTOCOL_VERSION = 'io.modelcontextprotocol/protocolVersion';
/** 服务端身份在 _meta 里的键名：客户端身份在 io.modelcontextprotocol/clientInfo 下。 */
const META_SERVER_INFO = 'io.modelcontextprotocol/serverInfo';

/** 我们是谁：写进每个响应的 _meta，客户端不用额外问一次。 */
function serverInfo() {
  return { name: 'ti-agent', version: app.getVersion() };
}

/** 桥接脚本：stdio 上的 JSON-RPC 逐条转发给本机的 TI Agent。 */
const BRIDGE_SCRIPT = `// TI Agent 本机 MCP 桥接：把 stdio 上的 JSON-RPC 转发给本机的 TI Agent。
// 由 TI Agent 自动生成，请勿手改（改了下次启动会被覆盖）。
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));

async function main() {
  const lines = readline.createInterface({ input: process.stdin });
  for await (const line of lines) {
    const text = line.trim();
    if (!text) continue;
    try {
      const response = await fetch(config.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + config.token,
        },
        body: text,
      });
      const payload = await response.text();
      if (payload) process.stdout.write(payload + '\\n');
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32603, message: '连不上 TI Agent：' + message },
        }) + '\\n',
      );
    }
  }
}

main();
`;

export interface McpServerHandle {
  /** 本机服务地址（带 /mcp）。 */
  url: string;
  /** 令牌：客户端每次请求都要带上。 */
  token: string;
  /** stdio 桥接脚本的路径（写进 userData）。 */
  bridgePath: string;
  close(): void;
}

/**
 * 对外暴露的工具：参数一律 JSON Schema（MCP 的工具描述形状）。
 *
 * cwd 一律可选：不给就用 TI Agent 手头的项目（最近动过的那个）。
 */
const TOOLS = [
  {
    name: 'ti_agent_ask',
    description:
      '在 TI Agent 里跑一轮对话并返回模型的回复。能读写工作区里的文件 —— 用于把复杂任务交给 TI Agent 去做。不给 cwd 就跑在 TI Agent 当前项目里。',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: '交给 TI Agent 的任务说明' },
        cwd: { type: 'string', description: '工作目录（默认当前项目）' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'ti_agent_search_code',
    description:
      '在项目里按符号或关键字找代码：返回定义处与被引用的文件。不给 cwd 就搜 TI Agent 当前项目。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '符号名或关键字' },
        cwd: { type: 'string', description: '项目目录（默认当前项目）' },
      },
      required: ['query'],
    },
  },
] as const;

/** 当前项目：最近动过的会话所属的项目；还没有会话就取最近更新的那个。 */
function currentProject(): { id: string; path: string } | null {
  const db = getDatabase();
  const bySession = db
    .prepare(
      `SELECT e.id AS id, e.local_path AS path FROM sessions s
       JOIN workspace_entries e ON e.id = s.project_id
       WHERE s.project_id IS NOT NULL AND e.local_path IS NOT NULL
       ORDER BY s.updated_at DESC LIMIT 1`,
    )
    .get() as { id: string; path: string } | undefined;
  if (bySession) return bySession;
  return (
    (db
      .prepare(
        `SELECT id, local_path AS path FROM workspace_entries
         WHERE kind='project' AND local_path IS NOT NULL AND remote_id IS NULL
         ORDER BY updated_at DESC LIMIT 1`,
      )
      .get() as { id: string; path: string } | undefined) ?? null
  );
}

/**
 * 目标目录：调用方给了就用给的（必须是目录），没给就用当前项目。
 *
 * 没有项目时如实说明 —— 猜一个目录跑起来，调用方反而不知道东西跑在哪。
 */
/**
 * 给定目录是否落在某个已登记项目里（项目根或项目内的子目录）。
 *
 * 只认已登记项目：否则本机任何进程拿到令牌就能把任意目录（D:\、家目录）变成工作区根，
 * 而下面还会把它登记成项目并强制 approval=always —— 等于一键接管整套权限模型。
 */
function knownProjectCovering(path: string): boolean {
  return getWorkspaceState().entries.some((item) => {
    if (item.kind !== 'project' || !item.path) return false;
    const root = resolve(item.path);
    return path === root || path.startsWith(root + sep);
  });
}

function targetDirectory(cwd: unknown): string {
  const given = typeof cwd === 'string' ? cwd.trim() : '';
  if (given) {
    const path = resolve(given);
    if (!statSync(path, { throwIfNoEntry: false })?.isDirectory())
      throw new Error(`这个目录不存在：${given}`);
    if (!knownProjectCovering(path))
      throw new Error(`这个目录不是已知项目：${given}。先在 TI Agent 里把它添加为项目，再调用。`);
    return path;
  }
  const project = currentProject();
  if (!project) throw new Error('TI Agent 里还没有项目：先添加一个项目，或在调用时给出目录。');
  return project.path;
}

/** 跑一轮对话：新建会话、在「工作区」权限档下执行、返回模型的回复。 */
async function askTool(prompt: string, cwd: string): Promise<string> {
  // 会话的工作目录来自项目身份：把目标目录登记成项目（已在库里就复用同一条）。
  const project = linkProjectFolder(cwd);
  const chat = newScheduledSession(project.id);
  if (!chat.sessionId) throw new Error('会话创建失败');
  // 外部调用时没人能点「同意」：授权询问按「始终」处理，工作区边界照旧。
  writeApprovalMode(chat.sessionId, 'always');
  const result = await askSession(chat.sessionId, {
    text: prompt,
    attachments: [],
    context: [],
    comments: [],
  });
  const reply = result.messages
    .filter((message) => message.role === 'assistant')
    .map((message) => message.content)
    .filter(Boolean)
    .join('\n\n')
    .trim();
  return reply || '（模型没有给出文字回复）';
}

/** 按符号检索代码：与聊天里的 search_code 同一套索引。 */
async function searchTool(query: string, cwd: string): Promise<string> {
  const index = await repoIndex(cwd).catch(() => null);
  if (!index) return '读不到这个目录的索引。';
  const hits = searchIndex(index, query, 20);
  if (!hits.length) return `没有找到与「${query}」相关的符号。`;
  return [
    `「${query}」在项目里有 ${hits.length} 处相关：`,
    ...hits.map((hit) => `${hit.kind} ${hit.file}：${hit.symbol}`),
  ].join('\n');
}

/** 调一个对外工具。 */
export async function callMcpTool(name: string, args: Record<string, unknown>): Promise<string> {
  if (name === 'ti_agent_ask') {
    const prompt = typeof args.prompt === 'string' ? args.prompt : '';
    if (!prompt) throw new Error('缺少 prompt');
    return askTool(prompt, targetDirectory(args.cwd));
  }
  if (name === 'ti_agent_search_code') {
    const query = typeof args.query === 'string' ? args.query : '';
    if (!query) throw new Error('缺少 query');
    return searchTool(query, targetDirectory(args.cwd));
  }
  throw new Error(`没有这个工具：${name}`);
}

/** JSON-RPC 的错误形状。 */
function rpcError(id: unknown, code: number, message: string) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

/** HTTP 头（IncomingMessage.headers 的形状：小写键，值可能是数组）。 */
type McpHeaders = Record<string, string | string[] | undefined>;

function headerValue(headers: McpHeaders | undefined, name: string): string | undefined {
  const raw = headers?.[name];
  return Array.isArray(raw) ? raw[0] : raw;
}

/**
 * 处理一次 JSON-RPC 请求，返回要回给客户端的结果（通知类没有 id，返回 null）。
 *
 * headers 是 HTTP 头：2026-07-28 起客户端把协议版本、方法名、工具名也放在头上
 * （MCP-Protocol-Version / Mcp-Method / Mcp-Name）。头与体不一致时拒绝 —— 猜错会
 * 静默地用错协议版本，比当场报错难查得多。规范要求这几个头必带，我们允许缺：
 * 少带只是没拿到头这份信息，不影响按体里的方法处理。
 */
export async function handleMcpRequest(body: unknown, headers?: McpHeaders): Promise<unknown> {
  const response = await dispatchMcpRequest(body, headers);
  if (!response || typeof response !== 'object') return response;
  const record = response as { result?: unknown };
  if (!record.result || typeof record.result !== 'object') return response;
  // 每个结果都带上 serverInfo：客户端不用为了知道我们是谁再问一次。
  return {
    ...record,
    result: {
      ...(record.result as Record<string, unknown>),
      _meta: { [META_SERVER_INFO]: serverInfo() },
    },
  };
}

async function dispatchMcpRequest(body: unknown, headers?: McpHeaders): Promise<unknown> {
  const request = body as {
    id?: unknown;
    method?: string;
    params?: { protocolVersion?: string; name?: string; _meta?: Record<string, unknown> } & Record<
      string,
      unknown
    >;
  };
  const id = request?.id;
  const method = request?.method ?? '';
  if (id === undefined) return null; // 通知：不用回。

  // 2026-07-28：协议版本写在头里，也可以在 params._meta 里再写一次。两处都写了却不一样，
  // 说明中间有人改过请求 —— 拒绝，别猜。
  const meta = request.params?._meta ?? {};
  const metaVersionRaw = meta[META_PROTOCOL_VERSION];
  const metaVersion = typeof metaVersionRaw === 'string' ? metaVersionRaw : undefined;
  const headerVersion = headerValue(headers, 'mcp-protocol-version');
  if (headerVersion && metaVersion && headerVersion !== metaVersion)
    return rpcError(
      id,
      -32602,
      `协议版本不一致：头里是 ${headerVersion}，_meta 里是 ${metaVersion}`,
    );
  const headerMethod = headerValue(headers, 'mcp-method');
  if (headerMethod && headerMethod !== method)
    return rpcError(id, -32602, `方法不一致：头里是 ${headerMethod}，请求体里是 ${method}`);
  const headerName = headerValue(headers, 'mcp-name');
  if (headerName && method === 'tools/call' && headerName !== request.params?.name)
    return rpcError(
      id,
      -32602,
      `工具名不一致：头里是 ${headerName}，请求体里是 ${request.params?.name}`,
    );

  // 无状态协议下客户端不会先发 initialize：它可以直接问我们支持什么。
  if (method === 'server/discover') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersions: KNOWN_PROTOCOLS,
        capabilities: { tools: { listChanged: false } },
        serverInfo: serverInfo(),
      },
    };
  }

  if (method === 'initialize') {
    const asked = request.params?.protocolVersion;
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion:
          typeof asked === 'string' && KNOWN_PROTOCOLS.includes(asked)
            ? asked
            : SUPPORTED_PROTOCOLS[0],
        capabilities: { tools: {} },
        serverInfo: serverInfo(),
      },
    };
  }
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  // ttlMs：告诉客户端这份清单能缓存多久（SEP-2549）。工具清单在本进程内不变，给五分钟。
  if (method === 'tools/list')
    return { jsonrpc: '2.0', id, result: { tools: TOOLS, ttlMs: LIST_TTL_MS } };
  if (method === 'tools/call') {
    const params = (request.params ?? {}) as { name?: string; arguments?: Record<string, unknown> };
    try {
      const text = await callMcpTool(params.name ?? '', params.arguments ?? {});
      return {
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text }], isError: false },
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: message }], isError: true },
      };
    }
  }
  return rpcError(id, -32601, `不支持的方法：${method}`);
}

/** 把配置与桥接脚本写进 userData：别的 MCP 客户端按这份配置启动桥接脚本。 */
function writeBridge(url: string, token: string): string {
  const directory = join(app.getPath('userData'), 'mcp');
  mkdirSync(directory, { recursive: true });
  const bridgePath = join(directory, 'ti-agent-mcp.cjs');
  writeFileSync(bridgePath, BRIDGE_SCRIPT, 'utf8');
  writeFileSync(join(directory, 'config.json'), JSON.stringify({ url, token }, null, 2), 'utf8');
  return bridgePath;
}

/** 起一个本机 MCP 服务：端口随机，令牌每次启动都换。 */
export async function startMcpServer(): Promise<McpServerHandle> {
  const token = randomUUID();
  const server: Server = createServer((request, response) => {
    // 处理里抛出的异常要变成一个 500，而不是主进程里的未处理拒绝。
    void handleHttp(request, response, token).catch(() => {
      if (response.headersSent) return;
      response.writeHead(500, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: '内部错误' }));
    });
  });
  // 监听失败要报错：端口拿不到时挂着不吭声，界面的开关会一直转。
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const url = `http://127.0.0.1:${port}/mcp`;
  const bridgePath = writeBridge(url, token);
  return {
    url,
    token,
    bridgePath,
    close: () => server.close(),
  };
}

/** 当前在跑的服务（没开就是 null）。 */
let running: McpServerHandle | null = null;

/** 给别的 MCP 客户端的配置片段：让它启动那个桥接脚本。 */
export function mcpClientConfig(handle: McpServerHandle): string {
  return JSON.stringify(
    {
      mcpServers: {
        'ti-agent': {
          command: 'node',
          args: [handle.bridgePath],
        },
      },
    },
    null,
    2,
  );
}

export function mcpServerStatus(): McpServerStatus {
  if (!running) return { enabled: false, url: '', bridgePath: '', clientConfig: '' };
  return {
    enabled: true,
    url: running.url,
    bridgePath: running.bridgePath,
    clientConfig: mcpClientConfig(running),
  };
}

/** 开或关本机 MCP 服务。开了就起服务并把配置写进 userData，关了就停掉。 */
export async function setMcpServerRunning(enabled: boolean): Promise<McpServerStatus> {
  if (enabled) {
    if (!running) running = await startMcpServer();
  } else if (running) {
    running.close();
    running = null;
  }
  return mcpServerStatus();
}

/** HTTP 边界：只认带令牌的 POST /mcp。 */
async function handleHttp(
  request: IncomingMessage,
  response: ServerResponse,
  token: string,
): Promise<void> {
  const send = (status: number, body: unknown) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  };
  if (request.method !== 'POST' || !request.url?.startsWith('/mcp')) {
    send(404, { error: '没有这个接口' });
    return;
  }
  if (request.headers.authorization !== `Bearer ${token}`) {
    send(401, { error: '令牌不对' });
    return;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    send(400, { error: '请求体不是 JSON' });
    return;
  }
  const result = await handleMcpRequest(body, request.headers);
  if (result === null) {
    response.writeHead(202);
    response.end();
    return;
  }
  send(200, result);
}
