// 迁移解析器：把各 agent 的会话与 MCP 配置解析成统一形状。
import { describe, expect, it } from 'vitest';

import { parseMcpConfig, parseMcpToml, parseSessionText } from '../migrate-parse';

describe('parseSessionText', () => {
  it('Claude Code 的 JSONL：用户与助手各一条，元信息取首行', () => {
    const text = [
      JSON.stringify({
        type: 'user',
        sessionId: 'abc',
        cwd: '/work/proj',
        timestamp: '2026-01-02T03:04:05Z',
        message: { role: 'user', content: '帮我改一下' },
      }),
      JSON.stringify({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: '改好了' }] },
      }),
    ].join('\n');
    const parsed = parseSessionText(text, 'jsonl');
    expect(parsed.messages).toEqual([
      { role: 'user', text: '帮我改一下' },
      { role: 'assistant', text: '改好了' },
    ]);
    expect(parsed.sessionId).toBe('abc');
    expect(parsed.cwd).toBe('/work/proj');
  });

  it('Codex 的 JSONL：response_item 与 event_msg 两种包装都要认', () => {
    const text = [
      JSON.stringify({
        type: 'response_item',
        payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '你好' }] },
      }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message', message: '在的' } }),
    ].join('\n');
    expect(parseSessionText(text, 'jsonl').messages).toEqual([
      { role: 'user', text: '你好' },
      { role: 'assistant', text: '在的' },
    ]);
  });

  it('Codex 的会话元信息在 payload 里：会话 id、工作目录与时间都要取到', () => {
    const text = [
      JSON.stringify({
        type: 'session_meta',
        timestamp: '2026-06-29T01:01:13.516Z',
        payload: { session_id: 'ses-1', cwd: 'D:\\axu', timestamp: '2026-06-29T01:01:07.258Z' },
      }),
      JSON.stringify({ type: 'turn_context', payload: { turn_id: 't1', cwd: 'D:\\axu' } }),
    ].join('\n');
    const parsed = parseSessionText(text, 'jsonl');
    expect(parsed.sessionId).toBe('ses-1');
    expect(parsed.cwd).toBe('D:\\axu');
    expect(parsed.time).toBe('2026-06-29T01:01:13.516Z');
  });

  it('Codex 注入的上下文块不进正文', () => {
    const text = JSON.stringify({
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'user',
        content: [
          {
            type: 'input_text',
            text: '<environment_context>\n  <cwd>D:\\axu</cwd>\n</environment_context>\n真正的问题',
          },
        ],
      },
    });
    expect(parseSessionText(text, 'jsonl').messages).toEqual([
      { role: 'user', text: '真正的问题' },
    ]);
  });

  it('Gemini 的 chats JSON：messages 数组，gemini 角色算助手', () => {
    const text = JSON.stringify({
      sessionId: 'g1',
      messages: [
        { type: 'user', content: '第一问' },
        { type: 'gemini', content: '第一答' },
      ],
    });
    const parsed = parseSessionText(text, 'json');
    expect(parsed.messages).toEqual([
      { role: 'user', text: '第一问' },
      { role: 'assistant', text: '第一答' },
    ]);
    expect(parsed.sessionId).toBe('g1');
  });

  it('OpenCode 的会话 JSON：标题在 info 里', () => {
    const text = JSON.stringify({
      info: { id: 'ses_1', title: '修登录' },
      messages: [{ role: 'assistant', parts: [{ type: 'text', text: '正文' }] }],
    });
    const parsed = parseSessionText(text, 'json');
    expect(parsed.title).toBe('修登录');
    expect(parsed.messages).toEqual([{ role: 'assistant', text: '正文' }]);
  });

  it('Aider 的 Markdown：按角色标题分段', () => {
    const text = ['# aider chat history', '', '## User', '改这里', '', '## Assistant', '已改'].join(
      '\n',
    );
    expect(parseSessionText(text, 'markdown').messages).toEqual([
      { role: 'user', text: '改这里' },
      { role: 'assistant', text: '已改' },
    ]);
  });

  it('思考块与坏行都不进结果', () => {
    const text = [
      '{不是 json',
      JSON.stringify({
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            { type: 'thinking', text: '先想一下' },
            { type: 'text', text: '结论' },
          ],
        },
      }),
    ].join('\n');
    expect(parseSessionText(text, 'jsonl').messages).toEqual([{ role: 'assistant', text: '结论' }]);
  });
});

describe('parseMcpConfig', () => {
  it('mcpServers 形状：命令、参数与环境变量', () => {
    const text = JSON.stringify({
      mcpServers: {
        fs: {
          command: 'npx',
          args: ['-y', '@modelcontextprotocol/server-filesystem'],
          env: { ROOT: '/tmp' },
        },
      },
    });
    expect(parseMcpConfig(text, 'json-mcpServers')).toEqual([
      {
        name: 'fs',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-filesystem'],
        env: { ROOT: '/tmp' },
      },
    ]);
  });

  it('OpenCode 形状：command 是数组，没有 command 的条目丢掉', () => {
    const text = JSON.stringify({
      mcp: {
        web: { type: 'local', command: ['uvx', 'mcp-server'], environment: { KEY: 'v' } },
        remote: { type: 'remote', url: 'https://example.com' },
      },
    });
    expect(parseMcpConfig(text, 'json-mcp')).toEqual([
      { name: 'web', command: 'uvx', args: ['mcp-server'], env: { KEY: 'v' } },
    ]);
  });

  it('坏 JSON 不报错，只是没有结果', () => {
    expect(parseMcpConfig('{不是 json', 'json-mcpServers')).toEqual([]);
  });
});

describe('parseMcpToml', () => {
  it('Codex 的 config.toml：只认 mcp_servers 表', () => {
    const text = [
      'model = "gpt-5"',
      '',
      '[mcp_servers.fs]',
      'command = "npx"',
      'args = [',
      '  "-y",',
      '  "@modelcontextprotocol/server-filesystem",',
      ']',
      'env = { ROOT = "/tmp", LEVEL = "debug" }',
      '',
      '[other.thing]',
      'command = "不该被认领"',
    ].join('\n');
    expect(parseMcpToml(text)).toEqual([
      {
        name: 'fs',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-filesystem'],
        env: { ROOT: '/tmp', LEVEL: 'debug' },
      },
    ]);
  });

  it('只有表头没有 command 的条目丢掉', () => {
    expect(parseMcpToml('[mcp_servers.empty]\nargs = ["x"]\n')).toEqual([]);
  });
});
