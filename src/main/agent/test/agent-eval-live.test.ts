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
import { collectTrajectoryFacts, appendEvalEntry, latestEvalEntry } from '../eval/score';
import { EVAL_SCENARIOS } from '../eval/scenarios';
import { loadEvalPack } from '../eval/pack';

const baseUrl = process.env.TI_AGENT_EVAL_BASE_URL;
const apiKey = process.env.TI_AGENT_EVAL_KEY;
const model = process.env.TI_AGENT_EVAL_MODEL ?? 'gpt-4o-mini';
const version = process.env.TI_AGENT_EVAL_VERSION ?? 'dev';
/** 分数比上一次低超过这个幅度就算回归。 */
const REGRESSION_DROP = 0.2;

afterAll(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe.skipIf(!baseUrl || !apiKey)('真模型评估', () => {
  // 数据集包（TI_AGENT_EVAL_PACK）优先：外部公开数据集按包格式导出就能直接跑。
  const scenarios = process.env.TI_AGENT_EVAL_PACK
    ? loadEvalPack(process.env.TI_AGENT_EVAL_PACK).scenarios
    : EVAL_SCENARIOS;
  for (const scenario of scenarios) {
    it(`${scenario.id}：真的做出来了吗`, async () => {
      // 每个场景一个干净工作区。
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
        appendEvalEntry(ledgerRoot, {
          ts: new Date().toISOString(),
          scenario: scenario.id,
          mode: 'live',
          version,
          score: 0,
          passed: false,
          detail: `运行出错：${error instanceof Error ? error.message : String(error)}`,
        });
        throw error;
      }
      const facts = collectTrajectoryFacts(worker, workspace);
      const { scoreTrajectory } = await import('../eval/score');
      const result = scoreTrajectory(facts, scenario.rubric);
      const detail = result.items
        .map((item) => `${item.ok ? '✓' : '✗'} ${item.name}（${item.detail}）`)
        .join('；');
      appendEvalEntry(ledgerRoot, {
        ts: new Date().toISOString(),
        scenario: scenario.id,
        mode: 'live',
        version,
        score: result.score,
        passed: result.passed,
        detail,
      });
      // 至少得做出一半来（全对是模型的事，门槛别定死）。
      expect(result.score).toBeGreaterThanOrEqual(0.5);
      // 回归：比上一次低太多就是退步。
      const previous = latestEvalEntry(ledgerRoot, scenario.id);
      if (previous && previous.mode === 'live')
        expect(result.score).toBeGreaterThanOrEqual(previous.score - REGRESSION_DROP);
      await worker.dispose();
    }, 360_000);
  }
});
