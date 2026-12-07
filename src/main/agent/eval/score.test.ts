// 轨迹打分与台账：真做出来才算过、说做完了但没产出照样判不过。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  aggregateScore,
  appendEvalEntry,
  firstIntervention,
  latestEvalEntry,
  medianScore,
  readEvalLedger,
  scoreTrajectory,
  type TrajectoryFacts,
} from './score';
import { EVAL_SCENARIOS } from './scenarios';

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
  it('只跑 lint 不算「验证过」：验证器自己从不跑 lint，那会儿台账是假绿', () => {
    const facts: TrajectoryFacts = {
      toolCalls: [{ name: 'bash', args: '{"command":"pnpm run lint"}' }],
      finalText: 'lint 过了。',
      files: {},
      systemPrompts: [],
    };
    const score = scoreTrajectory(facts, { ...rubric, requirePlan: false });
    const verification = score.items.find((item) => item.name === '跑过测试或类型检查');
    expect(verification?.ok).toBe(false);
  });

  it('要求 lint 时，跑过 lint 才算过', () => {
    const facts: TrajectoryFacts = {
      toolCalls: [{ name: 'bash', args: '{"command":"pnpm run lint"}' }],
      finalText: 'lint 过了。',
      files: {},
      systemPrompts: [],
    };
    const score = scoreTrajectory(facts, {
      id: 'lint',
      title: '跑过 lint',
      requireLint: true,
    });
    expect(score.items.find((item) => item.name === '跑过 lint')?.ok).toBe(true);
  });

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
    expect(result.items.find((item) => item.name === '跑过测试或类型检查')?.ok).toBe(false);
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

  it('问答类场景看的是回复里的结论，不产出文件', () => {
    const answered = scoreTrajectory(
      { toolCalls: [], finalText: '默认超时是 30000 毫秒。', files: {}, systemPrompts: [] },
      { id: 'q', title: '答对即可', expectText: '30000' },
    );
    expect(answered.passed).toBe(true);
    const missed = scoreTrajectory(
      { toolCalls: [], finalText: '我看了一下配置。', files: {}, systemPrompts: [] },
      { id: 'q', title: '答对即可', expectText: '30000' },
    );
    expect(missed.passed).toBe(false);
  });
});

describe('多档达成度', () => {
  const levels = [
    { score: 0.5, description: '只改了文件', expectFiles: [{ path: 'src/calc.ts' }] },
    {
      score: 1,
      description: '改对并验证过',
      expectFiles: [{ path: 'src/calc.ts' }],
      requireVerification: true,
    },
  ];

  it('旧评分项照旧工作：没有档位的包还是按布尔项打分', () => {
    const result = scoreTrajectory(
      {
        toolCalls: [{ name: 'bash', args: '{"command":"pnpm test"}' }],
        finalText: '',
        files: { 'src/calc.ts': 'a + b' },
        systemPrompts: [],
      },
      { id: 'old', title: '旧的', expectFiles: [{ path: 'src/calc.ts' }] },
    );
    expect(result.score).toBe(1);
    expect(result.passed).toBe(true);
    expect(result.items).toHaveLength(1);
  });

  it('取实际达成的那一档：分数与说明都来自那一档', () => {
    const facts: TrajectoryFacts = {
      toolCalls: [{ name: 'bash', args: '{"command":"pnpm typecheck"}' }],
      finalText: '',
      files: { 'src/calc.ts': 'a + b' },
      systemPrompts: [],
    };
    const result = scoreTrajectory(facts, { id: 'lv', title: '多档', levels });
    const item = result.items.find((entry) => entry.name === '达成度');
    expect(item?.score).toBe(1);
    expect(item?.ok).toBe(true);
    expect(item?.detail).toContain('改对并验证过');
  });

  it('只达成低档：记那一档的分数，没完全达成', () => {
    const facts: TrajectoryFacts = {
      toolCalls: [],
      finalText: '',
      files: { 'src/calc.ts': 'a + b' },
      systemPrompts: [],
    };
    const result = scoreTrajectory(facts, { id: 'lv', title: '多档', levels });
    const item = result.items.find((entry) => entry.name === '达成度');
    expect(item?.score).toBe(0.5);
    expect(item?.ok).toBe(false);
    expect(result.passed).toBe(false);
  });

  it('一档都没达成：这一项记 0', () => {
    const result = scoreTrajectory(
      { toolCalls: [], finalText: '', files: {}, systemPrompts: [] },
      { id: 'lv', title: '多档', levels },
    );
    const item = result.items.find((entry) => entry.name === '达成度');
    expect(item?.score).toBe(0);
    expect(item?.detail).toBe('没有达到任何一档');
  });

  it('多档项与布尔项一起：总分按各项达成度平均', () => {
    const facts: TrajectoryFacts = {
      toolCalls: [],
      finalText: '',
      files: { 'src/calc.ts': 'a + b' },
      systemPrompts: [],
    };
    const result = scoreTrajectory(facts, {
      id: 'lv',
      title: '多档',
      expectFiles: [{ path: 'src/calc.ts' }],
      levels,
    });
    // 一项布尔（1）+ 一项多档（0.5）。
    expect(result.score).toBe(0.75);
  });
});

describe('干预时机', () => {
  it('验证命令没过、模型也没再跑通：记第一次需要干预的那一步', () => {
    const facts: TrajectoryFacts = {
      toolCalls: [
        { name: 'write', args: '{"path":"src/calc.ts"}' },
        { name: 'bash', args: '{"command":"pnpm test"}', failed: true },
      ],
      finalText: '',
      files: {},
      systemPrompts: [],
    };
    expect(firstIntervention(facts)?.step).toBe(2);
  });

  it('模型后来自己跑通了验证：不用人介入', () => {
    const facts: TrajectoryFacts = {
      toolCalls: [
        { name: 'bash', args: '{"command":"pnpm test"}', failed: true },
        { name: 'bash', args: '{"command":"pnpm test"}' },
      ],
      finalText: '',
      files: {},
      systemPrompts: [],
    };
    expect(firstIntervention(facts)).toBeUndefined();
  });

  it('工具连着失败两次：记第二次失败那一步（模型在同一处卡住）', () => {
    const facts: TrajectoryFacts = {
      toolCalls: [
        { name: 'read', args: '{"path":"a.ts"}', failed: true },
        { name: 'read', args: '{"path":"a.ts"}', failed: true },
      ],
      finalText: '',
      files: {},
      systemPrompts: [],
    };
    expect(firstIntervention(facts)?.step).toBe(2);
  });

  it('一路顺利：没有干预', () => {
    const facts: TrajectoryFacts = {
      toolCalls: [{ name: 'read', args: '{"path":"a.ts"}' }],
      finalText: '',
      files: {},
      systemPrompts: [],
    };
    expect(firstIntervention(facts)).toBeUndefined();
  });
});

describe('多次与跨场景聚合', () => {
  it('中位数不受一次异常值影响', () => {
    expect(medianScore([1, 1, 0])).toBe(1);
    expect(medianScore([1, 0.5, 0])).toBe(0.5);
    expect(medianScore([0.8, 0.6])).toBe(0.7);
    expect(medianScore([])).toBe(0);
  });

  it('聚合分是各场景中位数的平均', () => {
    expect(aggregateScore([1, 0.5, 0])).toBeCloseTo(0.5);
    expect(aggregateScore([])).toBe(0);
  });

  it('场景不少于十个：太少就分不出退步还是噪声', () => {
    expect(EVAL_SCENARIOS.length).toBeGreaterThanOrEqual(10);
    // 场景 id 不能重：台账按 id 比对，重了就把两个场景的成绩混在一起。
    expect(new Set(EVAL_SCENARIOS.map((scenario) => scenario.id)).size).toBe(EVAL_SCENARIOS.length);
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

  it('旧台账行没有 intervention 字段：读得出来，当作没有', () => {
    mkdirSync(join(root, 'eval'), { recursive: true });
    writeFileSync(
      join(root, 'eval', 'history.jsonl'),
      `${JSON.stringify({
        ts: '2026-11-01T10:00:00.000Z',
        scenario: 'fix',
        mode: 'live',
        version: '2.35.0',
        score: 1,
        passed: true,
      })}\n`,
      'utf8',
    );
    const entries = readEvalLedger(root);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.score).toBe(1);
    expect(entries[0]?.intervention).toBeUndefined();
  });

  it('记了干预的行：读回来还是那一步', () => {
    appendEvalEntry(root, {
      ts: '2026-11-01T10:00:00.000Z',
      scenario: 'fix',
      mode: 'live',
      version: '2.35.0',
      score: 0,
      passed: false,
      intervention: { step: 3, reason: '验证命令没过，模型自己也没跑通' },
    });
    expect(readEvalLedger(root)[0]?.intervention).toEqual({
      step: 3,
      reason: '验证命令没过，模型自己也没跑通',
    });
  });

  it('没有干预就记 null', () => {
    appendEvalEntry(root, {
      ts: '2026-11-01T10:00:00.000Z',
      scenario: 'fix',
      mode: 'live',
      version: '2.35.0',
      score: 1,
      passed: true,
      intervention: null,
    });
    expect(readEvalLedger(root)[0]?.intervention).toBeNull();
  });
});
