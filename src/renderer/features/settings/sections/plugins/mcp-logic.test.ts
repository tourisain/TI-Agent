// MCP 页签纯逻辑测试：args/env 文本解析、表单校验、编辑补丁与状态徽标映射（通道经 window.tiAgent.capability，由主进程实现）。
import { describe, expect, it } from 'vitest';
import {
  MCP_PRESETS,
  mcpStatusBadge,
  mcpUpdatePatch,
  parseArgsText,
  parseEnvText,
  parseMcpForm,
  presetToForm,
  registryEntryConfig,
} from './mcp-logic';

describe('MCP 预置', () => {
  it('每个预置填进表单都能通过校验', () => {
    for (const preset of MCP_PRESETS()) {
      const parsed = parseMcpForm(presetToForm(preset), { create: true });
      expect(parsed.ok, preset.id).toBe(true);
      if (parsed.ok && parsed.type === 'stdio') {
        expect(parsed.name).toBe(preset.name);
        expect(parsed.command).toBe(preset.command);
        expect(parsed.args).toEqual(preset.args);
        expect(parsed.env).toEqual(preset.env);
      }
    }
  });

  it('名称不含空格（名称会拼进工具名前缀）', () => {
    for (const preset of MCP_PRESETS()) expect(preset.name).toMatch(/^\S+$/);
  });

  it('每个预置都写清了用之前得先备好什么', () => {
    for (const preset of MCP_PRESETS()) expect(preset.requires.length).toBeGreaterThan(0);
  });
});

describe('parseArgsText', () => {
  it('每行一个参数：去空白、忽略空行', () => {
    expect(parseArgsText('--yes\n  @scope/server  \n\n--port 8080\n')).toEqual([
      '--yes',
      '@scope/server',
      '--port 8080',
    ]);
  });
});

describe('parseEnvText', () => {
  it('每行 KEY=VALUE，允许空值与空行', () => {
    expect(parseEnvText('A=1\nB=\n\n C = 2 ')).toEqual({
      env: { A: '1', B: '', C: '2' },
      error: null,
    });
  });

  it('重复键以后一行为准', () => {
    expect(parseEnvText('A=1\nA=2')).toEqual({ env: { A: '2' }, error: null });
  });

  it('缺 = 的行报错并指明行号', () => {
    const result = parseEnvText('A=1\nBAD\nC=3');
    expect(result.error).toBe('环境变量第 2 行应为 KEY=VALUE 格式');
  });

  it('空键（= 开头或 KEY 为空白）报错', () => {
    expect(parseEnvText('=1').error).toBe('环境变量第 1 行应为 KEY=VALUE 格式');
    expect(parseEnvText(' =1').error).toBe('环境变量第 1 行应为 KEY=VALUE 格式');
  });

  it('值里保留后续的 = （以第一个 = 分割）', () => {
    expect(parseEnvText('CONN=a=b')).toEqual({ env: { CONN: 'a=b' }, error: null });
  });
});

describe('parseMcpForm', () => {
  const base = {
    type: 'stdio' as const,
    command: 'npx',
    argsText: '-y\nserver',
    envText: 'KEY=1',
    url: '',
    token: '',
  };
  const httpBase = {
    name: 's',
    type: 'http' as const,
    command: '',
    argsText: '',
    envText: '',
    url: '',
    token: '',
  };

  it('通过时返回去空白后的各字段', () => {
    expect(
      parseMcpForm(
        {
          name: ' weather ',
          type: 'stdio',
          argsText: '',
          envText: '',
          command: ' npx ',
          url: '',
          token: '',
        },
        { create: true },
      ),
    ).toEqual({ ok: true, name: 'weather', type: 'stdio', command: 'npx', args: [], env: {} });
    expect(parseMcpForm({ name: 'weather', ...base }, { create: true })).toEqual({
      ok: true,
      name: 'weather',
      type: 'stdio',
      command: 'npx',
      args: ['-y', 'server'],
      env: { KEY: '1' },
    });
  });

  it('名称必填且不含空白', () => {
    expect(parseMcpForm({ name: '  ', ...base }, { create: true })).toEqual({
      ok: false,
      error: '名称不能为空',
    });
    expect(parseMcpForm({ name: 'my server', ...base }, { create: true })).toEqual({
      ok: false,
      error: '名称不能包含空格',
    });
    expect(parseMcpForm({ name: 'my\tserver', ...base }, { create: true })).toEqual({
      ok: false,
      error: '名称不能包含空格',
    });
  });

  it('command：新建必填，编辑可留空（保持原值）', () => {
    expect(parseMcpForm({ name: 's', ...base, command: ' ' }, { create: true })).toEqual({
      ok: false,
      error: 'command 不能为空',
    });
    expect(parseMcpForm({ name: 's', ...base, command: '' }, { create: false })).toEqual({
      ok: true,
      name: 's',
      type: 'stdio',
      command: '',
      args: ['-y', 'server'],
      env: { KEY: '1' },
    });
  });

  it('env 格式错误直接透传给表单', () => {
    const result = parseMcpForm({ name: 's', ...base, envText: 'BAD' }, { create: true });
    expect(result).toEqual({ ok: false, error: '环境变量第 1 行应为 KEY=VALUE 格式' });
  });

  it('远程地址：新建必填，编辑留空 = 保持原值', () => {
    expect(parseMcpForm(httpBase, { create: true })).toEqual({
      ok: false,
      error: '远程 MCP 服务器要填地址',
    });
    expect(parseMcpForm(httpBase, { create: false })).toEqual({
      ok: true,
      name: 's',
      type: 'http',
      url: '',
      token: '',
    });
  });

  it('远程地址必须 https，本机回环可以用 http', () => {
    expect(parseMcpForm({ ...httpBase, url: 'nonsense' }, { create: true })).toEqual({
      ok: false,
      error: '地址格式不对',
    });
    expect(parseMcpForm({ ...httpBase, url: 'http://example.com/mcp' }, { create: true })).toEqual({
      ok: false,
      error: '远程 MCP 服务器必须用 https 地址（本机回环可以用 http）',
    });
    expect(parseMcpForm({ ...httpBase, url: 'https://example.com/mcp' }, { create: true })).toEqual(
      {
        ok: true,
        name: 's',
        type: 'http',
        url: 'https://example.com/mcp',
        token: '',
      },
    );
    expect(
      parseMcpForm({ ...httpBase, url: 'http://127.0.0.1:3000/mcp' }, { create: true }).ok,
    ).toBe(true);
    expect(
      parseMcpForm({ ...httpBase, url: 'http://localhost:3000/mcp' }, { create: true }).ok,
    ).toBe(true);
  });

  it('令牌可选', () => {
    expect(parseMcpForm({ ...httpBase, url: 'https://example.com/mcp' }, { create: true })).toEqual(
      {
        ok: true,
        name: 's',
        type: 'http',
        url: 'https://example.com/mcp',
        token: '',
      },
    );
    expect(
      parseMcpForm(
        { ...httpBase, url: 'https://example.com/mcp', token: 'secret' },
        { create: true },
      ),
    ).toEqual({
      ok: true,
      name: 's',
      type: 'http',
      url: 'https://example.com/mcp',
      token: 'secret',
    });
  });
});

describe('mcpUpdatePatch', () => {
  it('留空的 command/args/env 不进补丁（保持原值）', () => {
    expect(
      mcpUpdatePatch({ ok: true, name: 's', type: 'stdio', command: '', args: [], env: {} }),
    ).toEqual({ name: 's', type: 'stdio' });
  });

  it('填写过的字段进入补丁', () => {
    expect(
      mcpUpdatePatch({
        ok: true,
        name: 's',
        type: 'stdio',
        command: 'node',
        args: ['a.js'],
        env: { X: '1' },
      }),
    ).toEqual({ name: 's', type: 'stdio', command: 'node', args: ['a.js'], env: { X: '1' } });
  });

  it('远程地址：留空的 url/token 不进补丁（保持原值）', () => {
    expect(mcpUpdatePatch({ ok: true, name: 's', type: 'http', url: '', token: '' })).toEqual({
      name: 's',
      type: 'http',
    });
    expect(
      mcpUpdatePatch({ ok: true, name: 's', type: 'http', url: 'https://x/mcp', token: 't' }),
    ).toEqual({ name: 's', type: 'http', url: 'https://x/mcp', token: 't' });
  });
});

describe('registryEntryConfig', () => {
  it('stdio 条目：required 的环境变量给空串占位，非 required 的不给', () => {
    expect(
      registryEntryConfig({
        name: 'io.github.foo/bar',
        suggestedName: 'bar',
        type: 'stdio',
        command: 'npx',
        args: ['-y', '@foo/bar'],
        env: [
          { name: 'TOKEN', required: true },
          { name: 'OPTIONAL', required: false },
        ],
      }),
    ).toEqual({
      name: 'bar',
      type: 'stdio',
      command: 'npx',
      args: ['-y', '@foo/bar'],
      env: { TOKEN: '' },
    });
  });

  it('http 条目：只带地址', () => {
    expect(
      registryEntryConfig({
        name: 'io.github.foo/remote',
        suggestedName: 'remote',
        type: 'http',
        url: 'https://example.com/mcp',
      }),
    ).toEqual({ name: 'remote', type: 'http', url: 'https://example.com/mcp' });
  });
});

describe('mcpStatusBadge', () => {
  it('connecting 转圈，connected 绿点带工具数，disconnected 灰点，error 红点', () => {
    expect(mcpStatusBadge('connecting', null)).toEqual({
      label: '连接中',
      dotClass: 'text-muted-foreground',
      spin: true,
    });
    expect(mcpStatusBadge('connected', 3).label).toBe('已连接 · 3 个工具');
    expect(mcpStatusBadge('connected', 3).dotClass).toBe('bg-success');
    expect(mcpStatusBadge('connected', null).label).toBe('已连接');
    expect(mcpStatusBadge('disconnected', null)).toEqual({
      label: '未连接',
      dotClass: 'bg-muted-foreground/40',
      spin: false,
    });
    expect(mcpStatusBadge('error', null)).toEqual({
      label: '连接失败',
      dotClass: 'bg-destructive',
      spin: false,
    });
  });
});
