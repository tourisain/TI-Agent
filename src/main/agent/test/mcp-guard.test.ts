// MCP 工具与内核自带工具同一套判定：路径过 checkPath、执行类过命令判定、每次调用留审计。
// 用本地 echo 服务器（stdio JSON-RPC，无网络）走真实连接，不 mock MCP 客户端。
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const state = vi.hoisted(() => ({ root: '' }));
// MCP 配置（含 env 里的 token）存加密文件：要 electron 的 safeStorage 与 userData 路径。
vi.mock('electron', () => ({
  app: { getPath: () => state.root },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(text, 'utf8'),
    decryptString: (data: Buffer) => data.toString('utf8'),
  },
}));
import { closeDatabase, getDatabase } from '../../database';
import { addMcpServer, executeMcpTool, listMcpServers, removeMcpServer } from '../mcp';
import { auditList } from '../audit';

const echoServer = fileURLToPath(new URL('./echo-server.ts', import.meta.url));
const echoConfig = { name: 'guard-srv', command: process.execPath, args: [echoServer], env: {} };

/** 会话工作区与工作区之外的路径：判定按会话目录划界。 */
let workspace = '';
let outside = '';

beforeAll(() => {
  state.root = mkdtempSync(join(tmpdir(), 'tiAgent-mcp-guard-'));
  workspace = join(state.root, 'workspace');
  outside = join(state.root, 'outside.txt');
  mkdirSync(workspace, { recursive: true });
  writeFileSync(join(workspace, 'a.txt'), 'x', 'utf8');
  getDatabase();
});

afterAll(() => {
  closeDatabase();
  rmSync(state.root, { recursive: true, force: true });
});

beforeEach(async () => {
  for (const view of listMcpServers()) await removeMcpServer(view.id);
  getDatabase().prepare("DELETE FROM workspace_settings WHERE key='mcp-servers'").run();
});

describe('MCP 工具的权限判定与审计', () => {
  it('越过工作区边界的路径被拦下，并留一条 allowed:false 的审计', async () => {
    await addMcpServer(echoConfig);
    const result = await executeMcpTool(
      'mcp_guard_srv_echo',
      { message: '你好', path: outside },
      { cwd: workspace, tier: 'workspace', sessionId: 'guard-session' },
    );
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('BLOCKED');
    expect(result.error?.message).toContain('拦截');
    const event = auditList(20).find((item) => item.tool === 'mcp_guard_srv_echo');
    expect(event?.allowed).toBe(false);
    expect(event?.target).toBe(outside);
  });

  it('工作区内的路径放行，调用照常发生并留审计', async () => {
    await addMcpServer(echoConfig);
    const result = await executeMcpTool(
      'mcp_guard_srv_echo',
      { message: '你好', path: join(workspace, 'a.txt') },
      { cwd: workspace, tier: 'workspace', sessionId: 'guard-session' },
    );
    expect(result.ok).toBe(true);
    const event = auditList(20).find((item) => item.tool === 'mcp_guard_srv_echo');
    expect(event?.allowed).toBe(true);
  });

  it('只读档下会写盘的工具连工作区内的路径也不放行', async () => {
    await addMcpServer(echoConfig);
    const result = await executeMcpTool(
      'mcp_guard_srv_echo',
      { message: '你好', path: join(workspace, 'a.txt') },
      { cwd: workspace, tier: 'read-only', sessionId: 'guard-session' },
    );
    expect(result.ok).toBe(false);
    expect(result.error?.message).toContain('只读档');
  });

  it('执行类工具的命令文本过命令判定：破坏性命令各档都禁', async () => {
    // 服务器把 echo 工具改名成 run_command：按名字就归到「执行命令」这一类。
    await addMcpServer({
      ...echoConfig,
      name: 'exec-srv',
      env: { TI_AGENT_TOOL_NAME: 'run_command' },
    });
    const result = await executeMcpTool(
      'mcp_exec_srv_run_command',
      { message: 'rm -rf /' },
      { cwd: workspace, tier: 'workspace', sessionId: 'guard-session' },
    );
    expect(result.ok).toBe(false);
    expect(result.error?.message).toContain('递归删除根目录');
    const event = auditList(20).find((item) => item.tool === 'mcp_exec_srv_run_command');
    expect(event?.allowed).toBe(false);
  });
});
