// 缓存友好度回归：提示词的静态前缀要够长且在动态内容之前。
//
// 背景：prompt cache 的前缀匹配是精确且顺序的 —— 静态在前、动态在后，
// 且前缀要够长（各服务商门槛 1024 token ≈ 4KB 字符）。这些约束一旦被破坏，
// 缓存命中率会掉到 10~30%，每轮都在按全价付钱。
//
// 三个约束各有对应的回归：
//   1. 动态内容（项目上下文、用户指令）排在所有内置节之后
//   2. 静态前缀（tools+rules+docs+skills）超过 1024 token 门槛
//   3. Skill 描述按「转义后长度」截断
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AgentSession } from '@earendil-works/pi-coding-agent';
import { MockOpenAiServer, mockFrames } from './mock-openai-server';

const root = mkdtempSync(join(tmpdir(), 'tiAgent-cache-'));
vi.mock('electron', () => ({ app: { getPath: () => root } }));
vi.mock('../../database', () => ({ getDatabase: () => null }));
vi.mock('../providers', () => ({ llmProviders: () => [], usableLlmProviders: () => [] }));
vi.mock('../environment', () => ({ agentEnvironment: () => ({}) }));
vi.mock('../../settings/task-notify', () => ({ notifyRunFinished: () => {} }));
vi.mock('../packages', () => ({ packagesEnabled: () => true, recordLoadDiagnostics: () => {} }));

import { openPiSession } from '../pi';
import { clampSkillDescription } from '../pi';

let server: MockOpenAiServer;
let session: AgentSession;

beforeAll(async () => {
  // 自己放一个描述超长的技能：不依赖本机家目录里的技能，任何环境都能验证截断。
  const skills = join(root, 'skills');
  mkdirSync(join(skills, 'long-description'), { recursive: true });
  writeFileSync(
    join(skills, 'long-description', 'SKILL.md'),
    `---\nname: long-description\ndescription: ${'x'.repeat(500)}\n---\n\nbody\n`,
  );
  server = await MockOpenAiServer.start();
  session = await openPiSession({
    cwd: mkdtempSync(join(root, 'cwd-')),
    selection: {
      provider: {
        id: 'p',
        name: 'mock',
        baseUrl: server.baseUrl,
        apiKey: 'test-only',
        models: ['mock-model'],
        presetId: null,
        enabled: true,
      },
      model: 'mock-model',
      effort: null,
    },
    appendSystemPrompt: ['静态产品说明：TI Agent 是本地 Agent 工作台。'],
    // 动态内容：项目上下文会随项目变
    dynamicSections: { session_context: '当前项目：课题A\n项目目录：/tmp/x' },
    customTools: [],
    shellPath: process.env.SHELL ?? 'bash',
    skillPaths: [skills],
    globalSkillDirs: [skills],
    disabledSkills: new Set(),
    disabledTools: [],
  });
}, 60_000);

afterAll(async () => {
  await server?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** 取会话里那条 system 消息的分节。 */
async function sections(): Promise<Record<string, string>> {
  server.enqueue({
    kind: 'sse',
    frames: [mockFrames.textDelta('ok'), mockFrames.finishFrame('stop')],
  });
  await session.prompt('hello');
  const system = session.messages.find((message) => message.role === 'system') as
    { sections?: Record<string, string> } | undefined;
  return system?.sections ?? {};
}

describe('提示词的缓存友好度', () => {
  it('动态内容排在所有内置节之后 —— 它变了不该毁掉前面的缓存', async () => {
    const all = await sections();
    const names = Object.keys(all);
    expect(names).toContain('session_context');
    // 自定义节必须排在最后。
    expect(names[names.length - 1]).toBe('session_context');
    // 内置节里不该再出现动态内容。
    expect(all.addendum ?? '').not.toContain('当前项目');
    expect(all.addendum ?? '').toContain('静态产品说明');
  });

  it('静态前缀超过 1024 token 的缓存门槛', async () => {
    const all = await sections();
    const names = Object.keys(all);
    const dynamicIndex = names.indexOf('session_context');
    const staticBytes = names
      .slice(0, dynamicIndex)
      .reduce((sum, name) => sum + (all[name]?.length ?? 0), 0);
    // 门槛是 1024 token；字符数按 4 折算（保守：这里算的是字符不是 token）。
    expect(staticBytes / 4).toBeGreaterThan(1024);
  });
});

describe('Skill 描述截断', () => {
  it('短描述原样保留', () => {
    expect(clampSkillDescription('查待办')).toBe('查待办');
  });

  it('长描述被截断，并留出转义膨胀的余量', () => {
    const long = 'x'.repeat(5000);
    const clamped = clampSkillDescription(long);
    expect(clamped.length).toBeLessThanOrEqual(200);
    expect(clamped.endsWith('…')).toBe(true);
  });

  it('含大量待转义字符的描述，转义后也不超上限', () => {
    // `&` 转义成 `&amp;` 会膨胀 4 倍；截断必须按转义后长度算。
    const tricky = `"&<>".repeat(500)`;
    const clamped = clampSkillDescription(tricky);
    // 模拟 Pi 的 escapeXml 后仍要在上限内。
    const escaped = clamped
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
    expect(escaped.length).toBeLessThanOrEqual(200);
  });

  it('会话里的每个 skill 描述都在上限内', async () => {
    const all = await sections();
    const skills = all.skills ?? '';
    const descriptions = [...skills.matchAll(/<description>([\s\S]*?)<\/description>/g)].map(
      (match) => match[1] ?? '',
    );
    expect(descriptions.length).toBeGreaterThan(0);
    for (const description of descriptions) {
      expect(description.length).toBeLessThanOrEqual(200);
    }
  });
});
