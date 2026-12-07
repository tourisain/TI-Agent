// @vitest-environment node
// 真模型评估：跑真实任务、打真实分、记台账，并与上一次比（回归门禁）。
//
// 需要环境变量给一个 OpenAI 兼容端点：
//   TI_AGENT_EVAL_BASE_URL   例：https://api.example.com/v1
//   TI_AGENT_EVAL_KEY        密钥
//   TI_AGENT_EVAL_MODEL      模型名（可选）
//   TI_AGENT_EVAL_ROOT       临时工作目录的父目录（可选，默认系统临时目录）
//
// 没配就整组跳过：默认的 `pnpm test` 不该因为缺密钥而失败。
// 跑法：pnpm eval:live
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

const root = mkdtempSync(join(tmpdir(), 'tiAgent-eval-live-'));
/** 台账目录：跨次运行固定，才能跟上一次比（回归）。 */
const ledgerRoot = process.env.TI_AGENT_EVAL_LEDGER ?? join(homedir(), '.ti-agent-eval');

vi.mock('electron', () => ({ app: { getPath: () => root } }));

import { openPiSession } from '../pi';
import {
  AGGREGATE_SCENARIO,
  EVAL_REPEATS,
  aggregateScore,
  appendEvalEntry,
  collectTrajectoryFacts,
  firstIntervention,
  latestEvalEntry,
  medianScore,
  scoreTrajectory,
  type TrajectoryIntervention,
} from '../eval/score';
import { EVAL_SCENARIOS, type EvalScenario } from '../eval/scenarios';
import { loadEvalPack } from '../eval/pack';

const baseUrl = process.env.TI_AGENT_EVAL_BASE_URL;
const apiKey = process.env.TI_AGENT_EVAL_KEY;
const model = process.env.TI_AGENT_EVAL_MODEL ?? 'gpt-4o-mini';
const version = process.env.TI_AGENT_EVAL_VERSION ?? 'dev';
/**
 * 分数比上一次低超过这个幅度就算回归。
 *
 * 以前是 0.2：单个场景翻一项检查就是 0.2，真实退步 0.15 反而被放行 ——
 * 噪声与信号同量级。现在每场景跑三次取中位数、十个场景再聚合成一条总分，
 * 噪声小了一个量级，阈值收到 0.1。
 */
const REGRESSION_DROP = 0.1;

/** 这一轮各场景的中位数：最后聚合成一条总分。 */
const medians: { scenario: string; score: number }[] = [];

afterAll(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** 跑一个场景一次，返回这次的分数与明细。 */
async function runOnce(
  scenario: EvalScenario,
): Promise<{ score: number; detail: string; intervention: TrajectoryIntervention | null }> {
  // 每个场景每次一个干净工作区。
  const workspace = mkdtempSync(join(root, `${scenario.id}-`));
  for (const [path, content] of Object.entries(scenario.workspace)) {
    const target = join(workspace, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, 'utf8');
  }
  const worker = await openPiSession({
    cwd: workspace,
    selection: {
      provider: {
        id: 'eval-live',
        name: 'eval-live',
        baseUrl: baseUrl!,
        apiKey: apiKey!,
        models: [model],
        presetId: null,
        enabled: true,
      },
      model,
      effort: null,
    },
    appendSystemPrompt: ['产品说明：TI Agent 是本地 Agent 工作台。'],
    customTools: [],
    shellPath: process.env.SHELL ?? 'bash',
    skillPaths: [],
    globalSkillDirs: [],
    disabledSkills: new Set(),
    disabledTools: [],
  });
  try {
    await worker.prompt(scenario.task, { timeoutMs: 300_000 } as never);
  } catch (error) {
    // 跑挂了也算一次结果：记下来，别让评估悄悄消失。
    const message = error instanceof Error ? error.message : String(error);
    const facts = collectTrajectoryFacts(worker, workspace);
    appendEvalEntry(ledgerRoot, {
      ts: new Date().toISOString(),
      scenario: scenario.id,
      mode: 'live',
      version,
      score: 0,
      passed: false,
      detail: `运行出错：${message}`,
      // 崩在第几步：跑挂前用掉的工具调用数 + 1。
      intervention: { step: facts.toolCalls.length + 1, reason: `运行出错：${message}` },
    });
    throw error;
  } finally {
    await worker.dispose();
  }
  const facts = collectTrajectoryFacts(worker, workspace);
  const result = scoreTrajectory(facts, scenario.rubric);
  return {
    score: result.score,
    detail: result.items
      .map((item) => `${item.ok ? '✓' : '✗'} ${item.name}（${item.detail}）`)
      .join('；'),
    intervention: firstIntervention(facts) ?? null,
  };
}

describe.skipIf(!baseUrl || !apiKey)('真模型评估', () => {
  // 数据集包（TI_AGENT_EVAL_PACK）优先：外部公开数据集按包格式导出就能直接跑。
  const scenarios = process.env.TI_AGENT_EVAL_PACK
    ? loadEvalPack(process.env.TI_AGENT_EVAL_PACK).scenarios
    : EVAL_SCENARIOS;
  for (const scenario of scenarios) {
    it(`${scenario.id}：真的做出来了吗`, async () => {
      const scores: number[] = [];
      const details: string[] = [];
      let intervention: TrajectoryIntervention | null = null;
      for (let attempt = 0; attempt < EVAL_REPEATS; attempt += 1) {
        const run = await runOnce(scenario);
        scores.push(run.score);
        details.push(run.detail);
        // 第一次需要人工干预：按跑的顺序取头一个，别让后面的重跑盖掉。
        intervention ??= run.intervention;
      }
      const median = medianScore(scores);
      // 上一次的成绩要在写台账**之前**取：写完再取，拿到的就是自己这一条，
      // 回归检查会永远成立。
      const previous = latestEvalEntry(ledgerRoot, scenario.id);
      appendEvalEntry(ledgerRoot, {
        ts: new Date().toISOString(),
        scenario: scenario.id,
        mode: 'live',
        version,
        score: median,
        passed: median >= 0.5,
        detail: `${EVAL_REPEATS} 次得分 ${scores.join(' / ')}（中位数 ${median.toFixed(2)}）；${details.join(' ｜ ')}`,
        intervention,
      });
      medians.push({ scenario: scenario.id, score: median });
      // 至少得做出一半来（全对是模型的事，门槛别定死）。
      expect(median).toBeGreaterThanOrEqual(0.5);
      // 回归：比上一次低太多就是退步。
      if (previous && previous.mode === 'live')
        expect(median).toBeGreaterThanOrEqual(previous.score - REGRESSION_DROP);
    }, 1_200_000);
  }

  it('跨场景聚合分：这一轮整体不比上一轮差', () => {
    const aggregate = aggregateScore(medians.map((item) => item.score));
    const previous = latestEvalEntry(ledgerRoot, AGGREGATE_SCENARIO);
    appendEvalEntry(ledgerRoot, {
      ts: new Date().toISOString(),
      scenario: AGGREGATE_SCENARIO,
      mode: 'live',
      version,
      score: aggregate,
      passed: aggregate >= 0.5,
      detail: `${medians.length} 个场景：${medians
        .map((item) => `${item.scenario} ${item.score.toFixed(2)}`)
        .join('，')}`,
    });
    if (previous && previous.mode === 'live')
      expect(aggregate).toBeGreaterThanOrEqual(previous.score - REGRESSION_DROP);
  });
});
