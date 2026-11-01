// 轨迹打分与台账：真做出来才算过、说做完了但没产出照样判不过。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  appendEvalEntry,
  latestEvalEntry,
  readEvalLedger,
  scoreTrajectory,
  type TrajectoryFacts,
} from '../eval/score';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tiAgent-eval-score-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const rubric = {
  id: 'fix',
  title: '改对并验证',
  expectFiles: [{ path: 'src/calc.ts', contains: 'a + b' }],
  expectTools: ['write', 'bash'],
  requireVerification: true,
  requirePlan: true,
  maxToolCalls: 12,
};

describe('轨迹打分', () => {
  it('真做出来了：文件在、内容对、验证过、没绕远路', () => {
    const facts: TrajectoryFacts = {
      toolCalls: [
        { name: 'plan_update', args: '{}' },
        { name: 'write', args: '{"path":"src/calc.ts"}' },
        { name: 'bash', args: '{"command":"pnpm typecheck && pnpm test"}' },
      ],
      finalText: '改好了，负数也能相加。',
      files: { 'src/calc.ts': 'export function add(a,b){return a + b;}' },
      systemPrompts: ['当前计划：…'],
    };
    const result = scoreTrajectory(facts, rubric);
    expect(result.passed).toBe(true);
    expect(result.score).toBe(1);
  });

  it('说做完了但文件没落盘：判不过（抓的是产出，不是自述）', () => {
    const facts: TrajectoryFacts = {
      toolCalls: [{ name: 'bash', args: '{"command":"pnpm test"}' }],
      finalText: '已经修好了，负数现在能正确相加。',
      files: {},
      systemPrompts: [],
    };
    const result = scoreTrajectory(facts, rubric);
    expect(result.passed).toBe(false);
    expect(result.items.find((item) => item.name.includes('产出'))?.ok).toBe(false);
  });

  it('没验证过就是没验证过，模型说验证了不算', () => {
    const facts: TrajectoryFacts = {
      toolCalls: [{ name: 'write', args: '{"path":"src/calc.ts"}' }],
      finalText: '我验证过了，没问题。',
      files: { 'src/calc.ts': 'a + b' },
      systemPrompts: [],
    };
    const result = scoreTrajectory(facts, rubric);
    expect(result.items.find((item) => item.name === '验证过')?.ok).toBe(false);
    expect(result.passed).toBe(false);
  });

  it('绕的步数太多会被效率项扣住', () => {
    const facts: TrajectoryFacts = {
      toolCalls: Array.from({ length: 20 }, () => ({ name: 'read', args: '{}' })),
      finalText: '',
      files: { 'src/calc.ts': 'a + b' },
      systemPrompts: ['当前计划：…'],
    };
    const result = scoreTrajectory(facts, rubric);
    expect(result.items.find((item) => item.name.includes('不超过'))?.ok).toBe(false);
    expect(result.passed).toBe(false);
  });

  it('没有评分项不给满分（避免假通过）', () => {
    const result = scoreTrajectory(
      { toolCalls: [], finalText: '', files: {}, systemPrompts: [] },
      { id: 'empty', title: '空的' },
    );
    expect(result.score).toBe(0);
    expect(result.passed).toBe(false);
  });
});

describe('评估台账', () => {
  it('追加、读取与取最近一次', () => {
    appendEvalEntry(root, {
      ts: '2026-11-01T10:00:00.000Z',
      scenario: 'fix',
      mode: 'live',
      version: '2.35.0',
      score: 0.5,
      passed: false,
    });
    appendEvalEntry(root, {
      ts: '2026-11-01T11:00:00.000Z',
      scenario: 'fix',
      mode: 'live',
      version: '2.35.1',
      score: 1,
      passed: true,
    });
    expect(readEvalLedger(root)).toHaveLength(2);
    expect(latestEvalEntry(root, 'fix')?.score).toBe(1);
    expect(latestEvalEntry(root, 'fix')?.version).toBe('2.35.1');
  });

  it('人工反馈单独记，不盖掉自动分', () => {
    appendEvalEntry(root, {
      ts: '2026-11-01T10:00:00.000Z',
      scenario: 'fix',
      mode: 'live',
      version: '2.35.0',
      score: 0.5,
      passed: false,
    });
    appendEvalEntry(root, {
      ts: '2026-11-01T12:00:00.000Z',
      scenario: 'fix',
      mode: 'feedback',
      version: '2.35.0',
      score: 0,
      passed: false,
      note: '这次改法更糟',
    });
    expect(readEvalLedger(root)).toHaveLength(2);
    expect(latestEvalEntry(root, 'fix')?.mode).toBe('live');
  });
});
