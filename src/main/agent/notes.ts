/**
 * 工作笔记：会话计划与项目记忆。
 *
 * 长任务最容易丢的是目标与已确认的约束（压缩一次就没了），跨会话最容易丢的是
 * 「上次已经查清了什么」。这两样都落成文件、由模型自己读写 —— 做法照 Anthropic 的
 * 文件化记忆（memory tool）：状态存在上下文之外，需要时读回来。
 *
 * 计划随会话走（会话 id 一个文件），记忆随项目走（项目一个文件，跨会话复用）。
 * 都不联网、不出设备。
 *
 * 存储根由调用方传入（应用侧给 userData，测试与评估脚本给临时目录）——
 * 这一层不碰 Electron，才跑得进离线评估。
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';

export type PlanStepStatus = 'todo' | 'doing' | 'done' | 'blocked';

export interface PlanStep {
  text: string;
  status: PlanStepStatus;
}

export interface Plan {
  /** 本会话要达成的一件事（一句话）。 */
  goal: string;
  /** 用户确认过的约束：不许改、不能违反。 */
  constraints: string[];
  /** 步骤与状态。 */
  steps: PlanStep[];
  /** 其它要记住的（已确认的事实、放弃的方案等）。 */
  notes: string[];
}

const stepSchema = z.object({
  text: z.string().trim().min(1).max(300),
  status: z.enum(['todo', 'doing', 'done', 'blocked']),
});

export const planSchema = z.object({
  goal: z.string().trim().min(1).max(500),
  // 三个数组都可省：模型只想改一步时不必把整份计划重报一遍。
  constraints: z.array(z.string().trim().min(1).max(300)).max(20).default([]),
  steps: z.array(stepSchema).max(50).default([]),
  notes: z.array(z.string().trim().min(1).max(500)).max(30).default([]),
});

/** 笔记目录：<root>/notes（计划与记忆分开两个子目录）。 */
function notesRoot(root: string): string {
  return join(root, 'notes');
}

function planPath(root: string, sessionId: string): string {
  return join(notesRoot(root), 'plan', `${sessionId}.md`);
}

/** 记忆按项目分：项目会话用项目 id，随聊共用一份。 */
function memoryPath(root: string, key: string): string {
  const safe = key.replace(/[^a-zA-Z0-9_-]/g, '_');
  return join(notesRoot(root), 'memory', `${safe}.md`);
}

/** 计划的文件形态：人能读、模型能改。 */
function renderPlan(plan: Plan): string {
  const lines = [`# 目标`, plan.goal, '', `# 约束`];
  lines.push(
    ...(plan.constraints.length ? plan.constraints.map((item) => `- ${item}`) : ['（无）']),
  );
  lines.push('', '# 步骤');
  lines.push(
    ...(plan.steps.length
      ? plan.steps.map((step) => `- [${step.status}] ${step.text}`)
      : ['（无）']),
  );
  lines.push('', '# 备注');
  lines.push(...(plan.notes.length ? plan.notes.map((item) => `- ${item}`) : ['（无）']));
  return `${lines.join('\n')}\n`;
}

/** 读回计划：文件被手改过或坏了就当没有计划（不阻断这一轮对话）。 */
export function readPlan(root: string, sessionId: string): Plan | undefined {
  const path = planPath(root, sessionId);
  if (!existsSync(path)) return undefined;
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
  const section = (name: string): string[] => {
    const start = text.indexOf(`# ${name}`);
    if (start < 0) return [];
    const rest = text.slice(start + name.length + 2);
    const end = rest.search(/\n# /);
    return (end < 0 ? rest : rest.slice(0, end))
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('（无）'));
  };
  const steps = section('步骤')
    .map((line) => /^- \[(todo|doing|done|blocked)\]\s*(.+)$/.exec(line))
    .filter((match): match is RegExpExecArray => Boolean(match))
    .map((match) => ({ status: match[1] as PlanStepStatus, text: match[2]! }));
  const parsed = planSchema.safeParse({
    goal: section('目标')[0] ?? '',
    constraints: section('约束').map((line) => line.replace(/^-\s*/, '')),
    steps,
    notes: section('备注').map((line) => line.replace(/^-\s*/, '')),
  });
  return parsed.success ? parsed.data : undefined;
}

export function writePlan(root: string, sessionId: string, plan: Plan): void {
  const path = planPath(root, sessionId);
  mkdirSync(join(notesRoot(root), 'plan'), { recursive: true });
  writeFileSync(path, renderPlan(plan), 'utf8');
}

/**
 * 计划进提示词：每轮都要带着它，否则压缩一次目标与约束就没了。
 *
 * 没有计划就不注入 —— 空节只会占位置骗人。
 */
export function planSection(root: string, sessionId: string): string | undefined {
  const plan = readPlan(root, sessionId);
  if (!plan) return undefined;
  const lines = ['当前计划（每轮都在，压缩后也带着）：', `目标：${plan.goal}`];
  if (plan.constraints.length) lines.push(`约束：${plan.constraints.join('；')}`);
  if (plan.steps.length)
    lines.push(`步骤：${plan.steps.map((step) => `[${step.status}]${step.text}`).join('；')}`);
  if (plan.notes.length) lines.push(`备注：${plan.notes.join('；')}`);
  return lines.join('\n');
}

/** 项目记忆：追加式，一条一行（模型自己写的结论，跨会话复用）。 */
export function readMemory(root: string, key: string): string {
  const path = memoryPath(root, key);
  if (!existsSync(path)) return '';
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

export function appendMemory(root: string, key: string, text: string): number {
  const path = memoryPath(root, key);
  mkdirSync(join(notesRoot(root), 'memory'), { recursive: true });
  const when = new Date().toISOString().slice(0, 16).replace('T', ' ');
  appendFileSync(path, `- [${when}] ${text}\n`, 'utf8');
  return readMemory(root, key).split('\n').filter(Boolean).length;
}

/**
 * 决策与教训：模型从记忆里归纳出来的结论，单独一个文件。
 *
 * 原始记忆是流水（「查清了什么」），教训是结论（「下次该怎么做」）。两份都留着：
 * 流水用来查证，教训用来照做 —— 合并掉就只剩其中一样。
 */
function lessonsPath(root: string, key: string): string {
  const safe = key.replace(/[^a-zA-Z0-9_-]/g, '_');
  return join(notesRoot(root), 'memory', `${safe}.lessons.md`);
}

export function readLessons(root: string, key: string): string[] {
  const path = lessonsPath(root, key);
  if (!existsSync(path)) return [];
  try {
    return readFileSync(path, 'utf8').split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

/** 覆写决策与教训：归纳出的是「当前有效的结论」，不是流水账。 */
export function writeLessons(root: string, key: string, lessons: string[]): void {
  const path = lessonsPath(root, key);
  mkdirSync(join(notesRoot(root), 'memory'), { recursive: true });
  const when = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const lines = lessons.map((lesson) => `- [${when}] ${lesson}`);
  writeFileSync(path, lines.length ? `${lines.join('\n')}\n` : '', 'utf8');
}

/** 覆写项目记忆（删条目时用）。 */
function writeMemory(root: string, key: string, lines: string[]): void {
  const path = memoryPath(root, key);
  mkdirSync(join(notesRoot(root), 'memory'), { recursive: true });
  writeFileSync(path, lines.length ? `${lines.join('\n')}\n` : '', 'utf8');
}

/** 记忆最多读这么多行：再多就是日志，不是记忆。 */
const MEMORY_VIEW_LINES = 40;
/**
 * 记忆总量上限。
 *
 * 早期结论不能无限堆着：view 只给最近 40 条，更早的结论对它等于永久消失。
 * 到了上限就让它自己合并 —— 合并得能删，所以配 remove 动作。
 */
const MEMORY_MAX_LINES = 200;

function memoryTool(root: string, key: string): ToolDefinition {
  return {
    name: 'memory',
    label: 'memory',
    description:
      '项目记忆：一条条记下「已经查清的事实」，跨会话可用。' +
      '动作 view=读出已有记忆（可带 q 按关键词筛、offset 翻页），append=追加一条，remove=删掉与关键词有关的旧条目，reflect=把已查清的事实归纳成几条决策与教训。' +
      '接着做别的事之前先 view 一次，别把上轮已经查清的东西再探测一遍；' +
      '查清了结论、定位了文件、确认了约束，就 append 一条。',
    parameters: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          enum: ['view', 'append', 'remove', 'reflect'],
          description: '读出、追加、删除或归纳教训',
        },
        text: {
          type: 'string',
          maxLength: 1000,
          description: '追加的那一条（command=append 时必填）',
        },
        q: {
          type: 'string',
          maxLength: 100,
          description: '按关键词筛（view）或按关键词删（remove）：不区分大小写',
        },
        offset: {
          type: 'number',
          minimum: 0,
          description: '从第几条开始读（view 时翻页用）',
        },
        lessons: {
          type: 'array',
          items: { type: 'string', maxLength: 300 },
          maxItems: 20,
          description: '归纳出来的决策与教训（command=reflect 时必填）：下次照着做的结论',
        },
      },
      required: ['command'],
      additionalProperties: false,
    } as unknown as ToolDefinition['parameters'],
    execute: async (
      _id,
      params: {
        command: string;
        text?: string;
        q?: string;
        offset?: number;
        lessons?: string[];
      },
    ) => {
      const lines = readMemory(root, key).split('\n').filter(Boolean);
      const keyword = (params.q ?? '').trim().toLowerCase();
      if (params.command === 'reflect') {
        const lessons = (params.lessons ?? []).map((item) => item.trim()).filter(Boolean);
        if (!lessons.length)
          return {
            content: [
              { type: 'text' as const, text: '要归纳的教训不能为空（lessons 至少给一条）。' },
            ],
            details: undefined,
          };
        const previous = readLessons(root, key).length;
        writeLessons(root, key, lessons);
        return {
          content: [
            {
              type: 'text' as const,
              text: `已归纳 ${lessons.length} 条决策与教训（替换了原来的 ${previous} 条；原始记忆条目保留）。`,
            },
          ],
          details: undefined,
        };
      }
      if (params.command === 'view') {
        const lessons = readLessons(root, key);
        const lessonBlock = lessons.length
          ? `决策与教训（下次照着做）：\n${lessons.join('\n')}\n\n`
          : '';
        const matched = keyword
          ? lines.filter((line) => line.toLowerCase().includes(keyword))
          : lines;
        const offset = Math.max(0, Math.floor(params.offset ?? 0));
        const page = matched.slice(offset, offset + MEMORY_VIEW_LINES);
        const scope = keyword
          ? `其中 ${matched.length} 条与「${params.q}」有关`
          : `共 ${lines.length} 条`;
        if (!matched.length)
          return {
            content: [
              {
                type: 'text' as const,
                text:
                  (keyword
                    ? `项目记忆里没有与「${params.q}」有关的条目（现有 ${lines.length} 条）。`
                    : '项目记忆还是空的：查清了结论、定位了文件、确认了约束，就 append 一条。') +
                  (lessonBlock ? `\n\n${lessonBlock}` : ''),
              },
            ],
            details: undefined,
          };
        return {
          content: [
            {
              type: 'text' as const,
              text: `${lessonBlock}项目记忆（${scope}，这里给出第 ${offset + 1}–${offset + page.length} 条）：\n${page.join('\n')}`,
            },
          ],
          details: undefined,
        };
      }
      if (params.command === 'remove') {
        if (!keyword)
          return {
            content: [{ type: 'text' as const, text: '要删哪些条目得给关键词（q）。' }],
            details: undefined,
          };
        const kept = lines.filter((line) => !line.toLowerCase().includes(keyword));
        const removed = lines.length - kept.length;
        writeMemory(root, key, kept);
        return {
          content: [
            {
              type: 'text' as const,
              text: `已删掉 ${removed} 条与「${params.q}」有关的记忆（现有 ${kept.length} 条）。`,
            },
          ],
          details: undefined,
        };
      }
      const text = (params.text ?? '').trim();
      if (!text)
        return {
          content: [{ type: 'text' as const, text: '要追加的内容不能为空。' }],
          details: undefined,
        };
      if (lines.length >= MEMORY_MAX_LINES)
        return {
          content: [
            {
              type: 'text' as const,
              text:
                `项目记忆已满（${MEMORY_MAX_LINES} 条），不能再追加：` +
                '请先用 view 找出要合并的旧条目，用 remove 清掉，再 append 合并后的结论。',
            },
          ],
          details: undefined,
        };
      const total = appendMemory(root, key, text);
      return {
        content: [{ type: 'text' as const, text: `已记下（项目记忆现有 ${total} 条）。` }],
        details: undefined,
      };
    },
  };
}

function planTool(root: string, sessionId: string): ToolDefinition {
  return {
    name: 'plan_update',
    label: 'plan_update',
    description:
      '更新本会话的计划：目标、约束、步骤与状态、备注。' +
      '任务超过三步、或中途换了做法、或被卡住时更新一次 —— 计划每轮都在提示词里，' +
      '压缩后也带着它，是长任务不丢目标的地方。' +
      '工具整体替换当前计划：要保留的步骤请一并写上；只改了状态就只改那一条。',
    parameters: {
      type: 'object',
      properties: {
        goal: { type: 'string', maxLength: 500, description: '本会话要达成的一件事' },
        constraints: {
          type: 'array',
          items: { type: 'string', maxLength: 300 },
          maxItems: 20,
          description: '用户确认过的约束（不许改、不能违反）',
        },
        steps: {
          type: 'array',
          maxItems: 50,
          items: {
            type: 'object',
            properties: {
              text: { type: 'string', maxLength: 300 },
              status: { type: 'string', enum: ['todo', 'doing', 'done', 'blocked'] },
            },
            required: ['text', 'status'],
            additionalProperties: false,
          },
          description: '步骤与状态',
        },
        notes: {
          type: 'array',
          items: { type: 'string', maxLength: 500 },
          maxItems: 30,
          description: '已确认的事实、放弃的方案等',
        },
      },
      required: ['goal'],
      additionalProperties: false,
    } as unknown as ToolDefinition['parameters'],
    execute: async (_id, params: unknown) => {
      const parsed = planSchema.safeParse(params);
      if (!parsed.success)
        return {
          content: [
            {
              type: 'text' as const,
              text: `计划格式不对：${parsed.error.issues[0]?.message ?? '参数有问题'}。goal 必填，steps 里的 status 取 todo/doing/done/blocked。`,
            },
          ],
          details: undefined,
        };
      writePlan(root, sessionId, parsed.data);
      return {
        content: [
          {
            type: 'text' as const,
            text: `计划已更新：${parsed.data.steps.length} 个步骤（${parsed.data.steps.filter((step) => step.status === 'done').length} 个已完成）。`,
          },
        ],
        details: undefined,
      };
    },
  };
}

/** 计划工具（会话级）：没有会话就挂不上。 */
export function createPlanTool(root: string, sessionId: string | null): ToolDefinition | null {
  return sessionId ? planTool(root, sessionId) : null;
}

/** 记忆工具（项目级）。 */
export function createMemoryTool(root: string, key: string | null): ToolDefinition | null {
  return key ? memoryTool(root, key) : null;
}
