/**
 * 数据集包：把外部公开数据集（按它的格式导出）接进评估。
 *
 * 为什么是「包」而不是直接把数据集塞进仓库：SWE-bench 这类数据集的每条任务都
 * 带着上游仓库的代码与许可（各仓库不同），数据集本身也常标注「仅供评测」——
 * 塞进仓库等于替用户做了许可决定。所以我们只定格式，让用户自己导出、自己放。
 *
 * 包文件长这样（JSON）：
 * {
 *   "name": "ruler-sample",
 *   "source": "https://github.com/NVIDIA/RULER",
 *   "license": "见上游",
 *   "scenarios": [
 *     {
 *       "id": "ruler-001",
 *       "title": "在长文里找出答案",
 *       "task": "在 docs/manual.md 里找出「重试间隔」是多少秒。",
 *       "workspace": { "docs/manual.md": "……" },
 *       "rubric": {
 *         "id": "ruler-001",
 *         "title": "找到了答案",
 *         "expectFiles": [],
 *         "requirePlan": false,
 *         "maxToolCalls": 8,
 *         "levels": [
 *           { "score": 0.5, "description": "只找到了文件名", "expectTools": ["grep"] },
 *           { "score": 1, "description": "给出了秒数", "expectText": "30 秒" }
 *         ]
 *       }
 *     }
 *   ]
 * }
 */
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { TrajectoryRubric } from './score';

const rubricLevelSchema = z.object({
  score: z.number().min(0).max(1),
  description: z.string().min(1).max(300),
  expectFiles: z
    .array(
      z.object({ path: z.string().min(1).max(300), contains: z.string().max(2000).optional() }),
    )
    .max(20)
    .optional(),
  expectText: z.string().max(2000).optional(),
  expectTools: z.array(z.string().min(1).max(80)).max(20).optional(),
  requireVerification: z.boolean().optional(),
  requirePlan: z.boolean().optional(),
  maxToolCalls: z.number().int().min(1).max(500).optional(),
});

const rubricSchema = z.object({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(200),
  expectFiles: z
    .array(
      z.object({ path: z.string().min(1).max(300), contains: z.string().max(2000).optional() }),
    )
    .max(20)
    .optional(),
  expectTools: z.array(z.string().min(1).max(80)).max(20).optional(),
  forbidTools: z.array(z.string().min(1).max(80)).max(20).optional(),
  requireVerification: z.boolean().optional(),
  requirePlan: z.boolean().optional(),
  maxToolCalls: z.number().int().min(1).max(500).optional(),
  levels: z.array(rubricLevelSchema).max(10).optional(),
});

const scenarioSchema = z.object({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(200),
  task: z.string().min(1).max(8000),
  workspace: z.record(z.string().max(300), z.string().max(2_000_000)).default({}),
  rubric: rubricSchema,
});

const packSchema = z.object({
  name: z.string().min(1).max(120),
  source: z.string().max(300).optional(),
  license: z.string().max(300).optional(),
  scenarios: z.array(scenarioSchema).min(1).max(500),
});

export interface EvalPack {
  name: string;
  source?: string;
  license?: string;
  scenarios: {
    id: string;
    title: string;
    task: string;
    workspace: Record<string, string>;
    rubric: TrajectoryRubric;
  }[];
}

/**
 * 读一个数据集包。
 *
 * 读不了或格式不对就说清楚是哪一条不对 —— 包是用户自己导出的，格式对不上
 * 多半是导出脚本的问题，报「格式错误」等于让人自己猜。
 */
export function loadEvalPack(file: string): EvalPack {
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (error) {
    throw new Error(
      `读不了数据集包 ${file}：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `数据集包不是合法 JSON：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const parsed = packSchema.safeParse(data);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new Error(
      `数据集包格式不对：${first ? `${first.path.join('.')} ${first.message}` : '未知问题'}`,
    );
  }
  return parsed.data;
}
