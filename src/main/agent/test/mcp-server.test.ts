// 本机 MCP 服务：JSON-RPC 分发、令牌校验、工具调用，以及失败时如实说明。
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  /** 记下授权档位：外部调用时必须按「始终」，否则会挂在没人能点的询问上。 */
  approved: [] as string[],
  asked: [] as string[],
  /** 当前项目（没有就是 null）：没给 cwd 时的落点。 */
  project: null as { id: string; path: string } | null,
  /** 登记过的目录：linkProjectFolder 记下来，用来验证目标目录真的登记成项目了。 */
  linked: [] as string[],
  /** 已登记项目的根：cwd 必须落在它下面才放行。 */
  projectRoot: '',
}));

const root = mkdtempSync(join(tmpdir(), 'tiAgent-mcp-'));
state.projectRoot = root;

vi.mock('electron', () => ({
  app: { getPath: () => root, getVersion: () => '2.59.0' },
}));
vi.mock('../session', () => ({
  newScheduledSession: (projectId: string | null) => ({ sessionId: 'session-1', projectId }),
  askSession: async (_id: string, input: { text: string }) => {
    state.asked.push(input.text);
    return { messages: [{ role: 'assistant', content: '做完了。' }] };
  },
}));
vi.mock('../approval', () => ({
  writeApprovalMode: (id: string, mode: string) => state.approved.push(`${id}:${mode}`),
}));
vi.mock('../repo-index', () => ({
  repoIndex: async () => ({ root: 'D:/project', version: 1, files: {} }),
  searchIndex: () => [{ kind: 'function', file: 'src/auth.ts', symbol: 'authenticate' }],
}));
vi.mock('../../workspace/api', () => ({
  linkProjectFolder: (path: string) => {
    state.linked.push(path);
    return { id: 'p1', path };
  },
  // 只认已登记项目里的目录：测试里只有这一条。
  getWorkspaceState: () => ({ entries: [{ id: 'p1', kind: 'project', path: state.projectRoot }] }),
}));
vi.mock('../../database', () => ({
  getDatabase: () => ({
    prepare: (sql: string) => ({
      get: () => (sql.includes('FROM sessions') ? null : state.project),
    }),
  }),
}));

import { callMcpTool, handleMcpRequest, startMcpServer } from '../mcp-server';

/** JSON-RPC 的返回体（handleMcpRequest 返回 unknown，这里收窄成用得到的形状）。 */
function result(body: unknown): { result?: Record<string, unknown>; error?: { code: number } } {
  return body as { result?: Record<string, unknown>; error?: { code: number } };
}

describe('本机 MCP 服务', () => {
  beforeEach(() => {
    state.approved = [];
    state.asked = [];
    state.linked = [];
    state.project = { id: 'p1', path: 'D:/project' };
  });

  it('initialize 回客户端报的协议版本，认不得就回认得的那个', async () => {
    const known = result(
      await handleMcpRequest({
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26' },
      }),
    );
    expect(known.result?.protocolVersion).toBe('2025-03-26');
    const unknown = result(
      await handleMcpRequest({
        id: 2,
        method: 'initialize',
        params: { protocolVersion: '1999-01-01' },
      }),
    );
    expect(unknown.result?.protocolVersion).toBe('2025-06-18');
  });

  it('tools/list 给出两个工具，参数是 JSON Schema', async () => {
    const body = result(await handleMcpRequest({ id: 1, method: 'tools/list' }));
    const tools = body.result?.tools as { name: string; inputSchema: { type: string } }[];
    expect(tools.map((tool) => tool.name)).toEqual(['ti_agent_ask', 'ti_agent_search_code']);
    expect(tools[0]?.inputSchema.type).toBe('object');
  });

  it('tools/call 跑一轮对话：授权按「始终」，返回模型的回复', async () => {
    const body = result(
      await handleMcpRequest({
        id: 1,
        method: 'tools/call',
        params: { name: 'ti_agent_ask', arguments: { prompt: '看看这个项目' } },
      }),
    );
    expect(state.approved).toEqual(['session-1:always']);
    expect(state.asked).toEqual(['看看这个项目']);
    expect(JSON.stringify(body.result)).toContain('做完了。');
  });

  it('不给目录就跑在当前项目上；给了目录就用给的', async () => {
    await callMcpTool('ti_agent_ask', { prompt: 'a' });
    expect(state.linked).toEqual(['D:/project']);
    await callMcpTool('ti_agent_ask', { prompt: 'b', cwd: root });
    expect(state.linked.at(-1)).toBe(root);
  });

  it('没有项目又说不出目录时如实说明', async () => {
    state.project = null;
    await expect(callMcpTool('ti_agent_search_code', { query: 'x' })).rejects.toThrow('还没有项目');
    await expect(
      callMcpTool('ti_agent_search_code', { query: 'x', cwd: join(root, 'nope') }),
    ).rejects.toThrow('这个目录不存在');
  });

  it('工具报错时如实说明，不把整个请求打成失败', async () => {
    const body = result(
      await handleMcpRequest({
        id: 1,
        method: 'tools/call',
        params: { name: 'ti_agent_ask', arguments: {} },
      }),
    );
    expect(body.result?.isError).toBe(true);
    expect(JSON.stringify(body.result)).toContain('缺少 prompt');
  });

  it('server/discover：说清支持哪些版本与能力（无状态协议下客户端不问 initialize）', async () => {
    const body = result(await handleMcpRequest({ id: 1, method: 'server/discover' }));
    expect(body.result?.protocolVersions).toContain('2026-07-28');
    expect(body.result?.capabilities).toBeDefined();
    expect((body.result?.serverInfo as { name?: string })?.name).toBe('ti-agent');
  });

  it('每个结果都带 serverInfo，客户端不用再问一次', async () => {
    const body = result(await handleMcpRequest({ id: 1, method: 'ping' }));
    const meta = (body.result?._meta ?? {}) as Record<string, { name?: string }>;
    expect(meta['io.modelcontextprotocol/serverInfo']?.name).toBe('ti-agent');
  });

  it('头与体不一致就拒绝：协议版本、方法名、工具名', async () => {
    const version = result(
      await handleMcpRequest(
        {
          id: 1,
          method: 'ping',
          params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } },
        },
        { 'mcp-protocol-version': '2025-06-18' },
      ),
    );
    expect(version.error?.code).toBe(-32602);
    const method = result(
      await handleMcpRequest({ id: 2, method: 'ping' }, { 'mcp-method': 'tools/list' }),
    );
    expect(method.error?.code).toBe(-32602);
    const name = result(
      await handleMcpRequest(
        {
          id: 3,
          method: 'tools/call',
          params: { name: 'ti_agent_ask', arguments: { prompt: 'x' } },
        },
        { 'mcp-name': 'ti_agent_search_code' },
      ),
    );
    expect(name.error?.code).toBe(-32602);
  });

  it('tools/list 带 ttlMs：清单在本进程内不变，客户端可以缓存', async () => {
    const body = result(await handleMcpRequest({ id: 1, method: 'tools/list' }));
    expect(typeof body.result?.ttlMs).toBe('number');
  });

  it('initialize 报 2026-07-28 就照回它；报不认识的版本仍回旧版', async () => {
    const body = result(
      await handleMcpRequest({
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2026-07-28' },
      }),
    );
    expect(body.result?.protocolVersion).toBe('2026-07-28');
  });

  it('不支持的方法与通知：前者回错误码，后者不回', async () => {
    const unknown = result(await handleMcpRequest({ id: 1, method: 'resources/list' }));
    expect(unknown.error?.code).toBe(-32601);
    expect(await handleMcpRequest({ method: 'notifications/initialized' })).toBeNull();
  });

  it('没有这个工具就说清楚', async () => {
    await expect(callMcpTool('ti_agent_nope', {})).rejects.toThrow('没有这个工具');
  });

  it('HTTP 边界：没令牌不给接，路径不对与坏 JSON 各自报出来', async () => {
    const handle = await startMcpServer();
    try {
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
      expect((await fetch(handle.url, { method: 'POST', body })).status).toBe(401);
      const ok = await fetch(handle.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${handle.token}` },
        body,
      });
      expect(ok.status).toBe(200);
      // ping 的结果里也带 serverInfo（每个响应都带）。
      expect(result(await ok.json()).result).toEqual({
        _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'ti-agent', version: '2.59.0' } },
      });
      const wrongPath = await fetch(handle.url.replace('/mcp', '/other'), {
        method: 'POST',
        headers: { authorization: `Bearer ${handle.token}` },
        body,
      });
      expect(wrongPath.status).toBe(404);
      const broken = await fetch(handle.url, {
        method: 'POST',
        headers: { authorization: `Bearer ${handle.token}` },
        body: 'not json',
      });
      expect(broken.status).toBe(400);
    } finally {
      handle.close();
    }
  });
});
