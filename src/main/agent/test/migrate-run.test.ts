// 迁移执行链路：用临时 HOME 摆一套 Claude Code 的数据，跑扫描与导入，
// 确认指令并入、技能整目录复制、MCP 写进配置表、会话变成资料文档。
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const home = join(tmpdir(), `ti-agent-migrate-${process.pid}`);
const appData = join(home, 'appdata');
let instruction = '';
let documents: { folder: string; items: { name: string; content: string }[] } | null = null;
let mcpCalls: { name: string; command: string; args: string[] }[] = [];

vi.mock('electron', () => ({
  app: { getPath: (key: string) => (key === 'home' ? home : appData) },
}));

vi.mock('../../database', () => ({
  // 只有迁移要用的那张表：查项目列表（Aider 的历史在项目目录里）。
  getDatabase: () => ({
    prepare: () => ({ all: () => [], get: () => undefined, run: () => undefined }),
  }),
}));

vi.mock('../../settings/prefs', () => ({
  getAgentInstruction: () => instruction,
  setAgentInstruction: (value: string) => {
    instruction = value;
    return value;
  },
}));

vi.mock('../../workspace/api', () => ({
  importGeneratedDocuments: (folder: string, items: { name: string; content: string }[]) => {
    documents = { folder, items };
    return [];
  },
}));

vi.mock('../mcp', () => ({
  importMcpServers: async (servers: { name: string; command: string; args: string[] }[]) => {
    mcpCalls = servers;
    return { imported: servers.map((server) => server.name), skipped: [] };
  },
}));

vi.mock('../skills', () => ({ builtinSkillsDirectory: () => join(home, '.ti-agent', 'skills') }));

import { runMigration, scanMigrationSources } from '../migrate';

function write(relative: string, content: string) {
  const path = join(home, relative);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content, 'utf8');
  return path;
}

beforeEach(() => {
  instruction = '';
  documents = null;
  mcpCalls = [];
  write('.claude/CLAUDE.md', '# 我的偏好\n\n回答先给结论。\n');
  write('.claude/skills/review/SKILL.md', '---\nname: review\ndescription: 代码评审\n---\n');
  write(
    '.claude.json',
    JSON.stringify({ mcpServers: { fs: { command: 'npx', args: ['-y', 'server-fs'] } } }),
  );
  write(
    '.claude/projects/proj/session-1.jsonl',
    [
      JSON.stringify({ type: 'user', message: { role: 'user', content: '看看这段代码' } }),
      JSON.stringify({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: '没问题' }] },
      }),
    ].join('\n'),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('scanMigrationSources', () => {
  it('只读扫出各来源能迁什么，不读会话正文', async () => {
    const sources = await scanMigrationSources();
    const claude = sources.find((source) => source.id === 'claude-code');
    expect(claude?.label).toBe('Claude Code');
    expect(claude?.assets.instruction.map((asset) => asset.label)).toEqual(['CLAUDE.md']);
    expect(claude?.assets.skills.map((asset) => asset.label)).toEqual(['review']);
    expect(claude?.assets.mcp.map((asset) => asset.label)).toEqual(['fs']);
    expect(claude?.assets.sessions).toHaveLength(1);
    // 没装其它 agent 的来源只说明一句，不列条目。
    expect(sources.find((source) => source.id === 'cursor')?.note).toBe('未检测到可迁移的内容');
  });
});

describe('runMigration', () => {
  it('四类资产各归其位', async () => {
    const results = await runMigration({
      sources: ['claude-code'],
      categories: ['instruction', 'skills', 'mcp', 'sessions'],
    });
    expect(results).toHaveLength(4);
    expect(results.every((result) => result.imported === 1)).toBe(true);

    // 指令并进自定义指令（不覆盖已有内容）。
    expect(instruction).toContain('## 来自 Claude Code 的指令');
    expect(instruction).toContain('回答先给结论。');
    // 技能整目录复制进 ~/.ti-agent/skills。
    expect(existsSync(join(home, '.ti-agent', 'skills', 'review', 'SKILL.md'))).toBe(true);
    // MCP 写进配置表。
    expect(mcpCalls).toEqual([{ name: 'fs', command: 'npx', args: ['-y', 'server-fs'], env: {} }]);
    // 会话变成资料文档。
    expect(documents?.folder).toBe('迁移的会话');
    expect(documents?.items[0]?.name).toContain('Claude Code');
    expect(documents?.items[0]?.content).toContain('## 用户');
    expect(documents?.items[0]?.content).toContain('看看这段代码');
    expect(documents?.items[0]?.content).toContain('## 助手');
    expect(documents?.items[0]?.content).toContain('没问题');
  });

  it('没勾选的来源不动', async () => {
    const results = await runMigration({ sources: [], categories: ['sessions'] });
    expect(results).toEqual([]);
    expect(documents).toBe(null);
  });
});
