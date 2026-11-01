/**
 * 规划器：把目标自主拆成可执行的步骤，执行中或失败后重新规划。
 *
 * 为什么用子代理跑：规划要在**干净上下文**里做 —— 主会话的对话历史会把规划带偏
 * （聊得越多越容易顺着刚才的话往下写，而不是重新想这件事该怎么做）。子代理只读，
 * 它查清现状后交回结构化计划，主会话拿它执行。
 *
 * 做法照 Anthropic 的「主 agent 拿高层计划、子 agent 用干净上下文干脏活」那套：
 * 主 agent 协调，子 agent 深挖；规划器交回的是结构（目标/约束/步骤），不是一段散文。
 *
 * 三个用法对应三种情形：
 * - 首次规划：给目标，拆步骤。
 * - 执行中重规划：带上「上一版计划」与「已经做完了什么」，调整未做的部分。
 * - 失败后回溯：带上「失败信息」，先判断是计划错了还是执行错了，再给新计划。
 */
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { runReadonlySubagent, type SubagentContext } from './subagent';
import { planSchema, writePlan, type Plan } from './notes';

/** 规划器的系统提示：它是被派去拆解与核查的，不是去改东西的。 */
const PLANNER_PROMPT = [
  '你是一个规划器：把用户的目标拆成可执行的步骤，并说清每一步的依据。',
  '你只读不改：不创建、不修改、不删除任何文件，不提交、不推送。',
  '先查清现状再规划：用只读工具（read/grep/find/ls）看清相关文件与现状，不要凭空假设。',
  '步骤要可执行、可验证：每步写清「做什么」与「做完怎么算完成」，别写「优化一下代码」这种没法验收的话。',
  '约束单列：用户明确说过的不许改、不能违反的，一个字都不要放松。',
  '不确定的地方标进 notes，别当成已知。',
  '只输出一个 JSON 对象，不要解释文字：',
  '{"goal":"一句话目标","constraints":["约束"],"steps":[{"text":"步骤","status":"todo"}],"notes":["备注"]}',
  'status 只能是 todo / doing / done / blocked。',
].join('\n');

export interface PlannerContext extends SubagentContext {
  /** 计划与记忆的存储根。 */
  notesRoot: string;
  /** 计划写进哪个会话。 */
  sessionId: string;
}

export interface PlannerInput {
  goal: string;
  constraints?: string[];
  previousPlan?: string;
  failure?: string;
  done?: string;
}

/** 把子代理的回复读成结构化计划（容忍 ```json 围栏与前后废话）。 */
export function parsePlannedPlan(reply: string): Plan | undefined {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(reply);
  const body = fenced?.[1] ?? reply;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return undefined;
  try {
    const parsed = planSchema.safeParse(JSON.parse(body.slice(start, end + 1)));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** 拼给规划器的任务说明。 */
export function plannerQuestion(input: PlannerInput): string {
  const lines = [`目标：${input.goal}`];
  if (input.constraints?.length) lines.push(`约束（不许违反）：${input.constraints.join('；')}`);
  if (input.previousPlan) lines.push(`上一版计划：\n${input.previousPlan}`);
  if (input.done) lines.push(`已经做完的：\n${input.done}`);
  if (input.failure) {
    lines.push(
      `上一轮失败：\n${input.failure}`,
      '先判断是计划错了还是执行错了：计划错了就换做法（必要时删掉不相关的步骤），执行错了就把这一步拆细或加上前置检查。',
    );
  }
  lines.push('按系统提示的 JSON 格式给出计划。');
  return lines.join('\n\n');
}

/**
 * 规划工具：主会话用它要一份计划，或要一份改过的计划。
 *
 * 计划会写进会话的计划文件 —— 下一轮它就在提示词里（压缩后也带着）。
 */
export function createPlannerTool(context: PlannerContext): ToolDefinition {
  return {
    name: 'plan_task',
    label: 'plan_task',
    description:
      '要一个规划器把目标拆成可执行的步骤：它会在干净上下文里查清现状再拆（不改任何文件），' +
      '交回目标、约束、步骤与状态。计划会写进本会话，每轮都在提示词里。' +
      '三种用法：首次规划给 goal；中途调整给 previousPlan 与 done；' +
      '失败后回溯给 failure（先分清是计划错了还是执行错了）。',
    parameters: {
      type: 'object',
      properties: {
        goal: { type: 'string', maxLength: 500, description: '要达成的一件事' },
        constraints: {
          type: 'array',
          items: { type: 'string', maxLength: 300 },
          maxItems: 20,
          description: '用户确认过的约束（不许改、不能违反）',
        },
        previousPlan: {
          type: 'string',
          maxLength: 4000,
          description: '上一版计划（重规划时带上）',
        },
        done: { type: 'string', maxLength: 2000, description: '已经做完的部分' },
        failure: { type: 'string', maxLength: 2000, description: '失败信息（回溯时带上）' },
      },
      required: ['goal'],
    } as unknown as ToolDefinition['parameters'],
    execute: async (_id, params: PlannerInput, signal) => {
      const handoff = await runReadonlySubagent(
        context,
        plannerQuestion(params),
        signal ?? undefined,
        PLANNER_PROMPT,
      );
      if (handoff.status !== 'completed')
        return {
          content: [
            {
              type: 'text' as const,
              text:
                `规划没成（${handoff.status}）：${handoff.reason ?? '子代理没给出结果'}。` +
                '可以自己拆一版写进 plan_update，或把失败原因说清再试一次。',
            },
          ],
          details: undefined,
        };
      const plan = parsePlannedPlan(handoff.output);
      if (!plan)
        return {
          content: [
            {
              type: 'text' as const,
              text: '规划器的回复不是计划 JSON，没法用。让自己用 plan_update 写一版，或再试一次。',
            },
          ],
          details: undefined,
        };
      writePlan(context.notesRoot, context.sessionId, plan);
      return {
        content: [
          {
            type: 'text' as const,
            text:
              `计划已写好（${plan.steps.length} 步，用了 ${Math.round(handoff.durationMs / 1000)}s）：\n` +
              plan.steps.map((step) => `- [${step.status}] ${step.text}`).join('\n'),
          },
        ],
        details: undefined,
      };
    },
  };
}
