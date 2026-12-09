// 远程会话必须是「七个远程工具 + 本机工具（联网/MCP）」，且不能带 ti 命令桥：工具名一旦被
// excludeTools 过滤，同名覆盖就会失效，模型会拿远端路径调用 Pi 内置工具，在 Windows 上写到本地盘。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';

const state = vi.hoisted(() => ({
  remote: true,
  disabled: new Set<string>(['web_fetch', 'read']),
  tier: 'workspace',
  approval: [] as [string, string][],
}));

vi.mock('electron', () => ({ app: { getPath: () => 'C:\\data' } }));
vi.mock('../../database', () => ({
  getDatabase: () => ({
    prepare: () => ({ get: () => ({ name: '课题' }), all: () => [] }),
  }),
}));
vi.mock('../../storage', () => ({ storageDirectory: () => 'C:\\data' }));
vi.mock('../../settings/prefs', () => ({
  getAgentInstruction: () => '',
  savedSandboxTier: () => state.tier,
  savedKernelTier: () => 'low-integrity',
  // 上下文策略关着：召回工具不挂（它就是为了找回被压缩掉的历史）。
  experimentEnabled: () => false,
  getContextBudget: () => '256k',
}));
// 不受限档要把会话的授权档位落成「始终」，这里只看它被怎么写。
vi.mock('../../agent/approval', () => ({
  writeApprovalMode: (sessionId: string, mode: string) => {
    state.approval.push([sessionId, mode]);
  },
}));
vi.mock('../../workspace/api', () => ({
  remoteProjectOf: (id: string) => (state.remote && id === 'p-remote' ? { remoteId: 'r1' } : null),
}));
vi.mock('../api', () => ({
  remoteById: () => ({
    id: 'r1',
    label: 'gpu',
    host: 'root@10.0.0.5',
    port: null,
    keyPath: null,
    createdAt: '',
  }),
  targetOf: () => ({ host: 'root@10.0.0.5', keyPath: null }),
}));
// 真实实现要动态加载 Pi（纯 ESM）：这里只关心名字与组合，工具体换成空壳。
vi.mock('../operations', () => ({
  remoteTools: async (_cwd: string, _target: unknown): Promise<ToolDefinition[]> =>
    ['read', 'write', 'edit', 'bash', 'ls', 'find', 'grep'].map((name) => ({
      name,
      label: name,
      description: `${name}（远端）`,
      parameters: { type: 'object' } as unknown as ToolDefinition['parameters'],
      execute: async () => ({ content: [], details: undefined }),
    })),
}));
// 镜像要真的 ssh：这里只验证「镜像结果怎么接给 Pi」。
vi.mock('../context', () => ({
  syncRemoteContext: async () => ({
    skillPaths: [
      'C:\\data\\remote-context\\r1\\p-remote\\repo\\.agents\\skills',
      'C:\\data\\remote-context\\r1\\p-remote\\home\\.ti-agent\\skills',
    ],
    agentsFiles: [{ path: '/root/proj/AGENTS.md', content: '暗号：菠萝' }],
  }),
}));
vi.mock('../../agent/commands', () => ({
  COMMAND_BRIDGE: 'ti() { :; }',
  startDomainBridge: () => ({ url: 'http://127.0.0.1:1', token: 'token' }),
  commandSummary: () => '- todo：查询与管理个人待办\n  query_todos（查待办）',
}));
vi.mock('../../terminal', () => ({ locateBash: () => 'C:\\Git\\bash.exe' }));
// 远程会话与本地会话一样带上已启用的 Pi packages（扩展代码在本机运行）。
vi.mock('../../agent/packages', () => ({
  enabledPackageSources: () => [{ source: 'C:\\pkgs\\demo', themes: [] }],
  packageNpmCommand: () => undefined,
  readDisabledPrompts: () => new Set<string>(),
}));
vi.mock('../../agent/skills', () => ({
  builtinSkillPaths: () => new Set<string>(),
  builtinSkillsDirectory: () => 'C:\\skills',
  ensureBuiltinSkills: () => {},
  effectiveDisabledSkills: () => new Set<string>(),
  globalSkillDirectories: () => ['C:\\skills'],
  readDisabledSkillPaths: () => new Set<string>(),
}));
vi.mock('../../agent/mcp', () => ({
  mcpToolDefinitions: () => [],
  executeMcpTool: vi.fn(),
  readyMcpServers: async () => {},
}));
vi.mock('../../agent/tools', () => ({ readDisabledTools: () => state.disabled }));

import { agentEnvironment } from '../../agent/environment';

const names = (tools: ToolDefinition[]) => tools.map((tool) => tool.name).sort();

beforeEach(() => {
  state.remote = true;
  state.disabled = new Set(['web_fetch', 'read']);
  state.tier = 'workspace';
  state.approval = [];
});

describe('远程会话环境', () => {
  it('给七个远程工具加本机工具，且不带 ti 命令桥', async () => {
    const options = await agentEnvironment().sessionOptions('p-remote', '/root/proj');
    expect(names(options.customTools)).toEqual(
      [
        'bash',
        'edit',
        'find',
        'grep',
        'ls',
        'memory',
        'read',
        // 裁掉的工具输出存进本机索引，远程会话的输出也一样能查回。
        'search_output',
        'web_fetch',
        'web_search',
        'write',
      ].sort(),
    );
    expect(options.commandPrefix).toBeUndefined();
    // 远端连接信息是动态内容（随项目变），不进缓存前缀，挪到自定义节里。
    expect(options.appendSystemPrompt.join('\n')).not.toContain('远端项目目录');
    expect(options.dynamicSections?.session_context).toContain('远端项目目录：/root/proj');
    expect(options.appendSystemPrompt.join('\n')).not.toContain('tiAgent help');
  });

  it('用户关掉的能力名单不会波及七个工具名', async () => {
    const options = await agentEnvironment().sessionOptions('p-remote', '/root/proj');
    // web_fetch 仍按用户设置剔除；read 是内置名，必须保留（否则同名覆盖失效）。
    expect([...options.disabledTools]).toEqual(['web_fetch']);
  });

  it('只挂镜像里的远端技能，不挂本地校园技能', async () => {
    const options = await agentEnvironment().sessionOptions('p-remote', '/root/proj');
    expect(options.skillPaths).toEqual([
      'C:\\data\\remote-context\\r1\\p-remote\\repo\\.agents\\skills',
      'C:\\data\\remote-context\\r1\\p-remote\\home\\.ti-agent\\skills',
    ]);
    expect(options.skillPaths).not.toContain('C:\\skills');
    // 镜像里的远端技能与本机全局技能一样按名称开关。
    expect(options.globalSkillDirs).toEqual(expect.arrayContaining(options.skillPaths));
  });

  it('远端 AGENTS.md 的内容与远端路径一起注入，本地全局上下文不丢', async () => {
    const options = await agentEnvironment().sessionOptions('p-remote', '/root/proj');
    const base = [{ path: 'C:\\data\\AGENTS.md', content: '全局' }];
    expect(options.agentsFilesOverride!({ agentsFiles: base })).toEqual({
      agentsFiles: [...base, { path: '/root/proj/AGENTS.md', content: '暗号：菠萝' }],
    });
  });

  it('已启用的 Pi packages 照常加载', async () => {
    const options = await agentEnvironment().sessionOptions('p-remote', '/root/proj');
    expect(options.packages).toEqual([{ source: 'C:\\pkgs\\demo', themes: [] }]);
  });
});

describe('本地会话环境', () => {
  it('保留 ti 命令桥与内置工具，不给远程工具', async () => {
    state.remote = false;
    const options = await agentEnvironment().sessionOptions('p-local', 'E:\\proj');
    expect(names(options.customTools)).toEqual([
      'apply_patch',
      'bash',
      'browser_use',
      // 长命令转后台之后的任务表。
      'command_jobs',
      // 桌面操作驱动的首装（带哈希与签名校验）。
      'computer_use_setup',
      'edit',
      'env_probe',
      'find',
      'grep',
      'ls',
      'memory',
      // 项目知识：会过时的事实，超过一周没核验就提醒复核。
      'project_knowledge_verify',
      'read',
      'screen_capture',
      // 界面元素列举：前台窗口的控件树（本机 UIA）。
      'screen_elements',
      'screen_watch',
      // 裁掉的工具输出能查回：原文在本机索引里。
      'search_output',
      // search_code 不在：测试里的 cwd 是假路径，索引里没有源文件，挂了也查不到东西。
      // Obsidian 库：把笔记摆到右侧面板，并把正文读回来。
      'vault_open',
      'web_fetch',
      'web_search',
      'write',
    ]);
    expect(options.commandPrefix).toContain('TI_AGENT_COMMAND_URL');
  });

  it('不受限档不改写会话的授权档位：改由 readApprovalMode 按当前档位叠加', async () => {
    state.remote = false;
    state.tier = 'unrestricted';
    await agentEnvironment().sessionOptions('p-local', 'E:\\proj', 's-1');
    // 写进去就退不回来了：切回别的档也照样不问。档位是全局设置，读取时叠加即可。
    expect(state.approval).toEqual([]);
  });

  it('其它档位不动会话的授权档位', async () => {
    state.remote = false;
    await agentEnvironment().sessionOptions('p-local', 'E:\\proj', 's-1');
    expect(state.approval).toEqual([]);
  });

  it('不受限档：提示词里带上「已授权」的会话前提（逆向与网安属于工作范围）', async () => {
    state.remote = false;
    state.tier = 'unrestricted';
    const options = await agentEnvironment().sessionOptions('p-local', 'E:\\proj', 's-1');
    const prompt = options.appendSystemPrompt.join('\n');
    expect(prompt).toContain('逆向工程');
    expect(prompt).toContain('已经明确授权');
    // 授权范围以本机声明为准：scope 文件里的第三方资产也在范围内。
    expect(prompt).toContain('scope.txt');
    expect(prompt).toContain('第三方资产');
  });

  it('其它档位不加这段会话前提', async () => {
    state.remote = false;
    const options = await agentEnvironment().sessionOptions('p-local', 'E:\\proj', 's-1');
    expect(options.appendSystemPrompt.join('\n')).not.toContain('逆向工程');
  });
});
