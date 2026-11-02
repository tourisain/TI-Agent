/**
 * 轨迹打分：把「这一路做得怎么样」从会话记录里算出来。
 *
 * 单元测试问「某个函数算得对不对」，轨迹打分问的是另一件事：
 * 模型跑完这一路，**真的**把用户要的东西做出来了吗？验证过吗？
 * 有没有编造（说做完了但没有产出）？来回绕了多少步？
 *
 * 这些指标是回归套件与在线学习的共同底座：有了它，一次改动好不好是能量出来的，
 * 而不是靠人感觉。
 */
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  type Dirent,
} from 'node:fs';
import { join, relative } from 'node:path';
import type { AgentSession } from '@earendil-works/pi-coding-agent';

export interface TrajectoryToolCall {
  name: string;
  /** 参数字符串（工具原始参数）。 */
  args: string;
}

export interface TrajectoryFacts {
  /** 工具调用（按顺序）。 */
  toolCalls: TrajectoryToolCall[];
  /** 助手最后一段回复。 */
  finalText: string;
  /** 工作区里真实存在的文件：路径 → 正文。 */
  files: Record<string, string>;
  /** 每轮送出去的系统提示词（判断计划有没有进上下文）。 */
  systemPrompts: string[];
}

export interface TrajectoryRubric {
  id: string;
  title: string;
  /** 必须产出的文件：路径 + 可选的必须包含的文本。 */
  expectFiles?: { path: string; contains?: string }[];
  /** 最终回复里必须出现的结论（问答类场景用：它不产出文件，答案在回复里）。 */
  expectText?: string;
  /** 必须出现过的工具。 */
  expectTools?: string[];
  /** 不许出现的工具（出现即判失败）。 */
  forbidTools?: string[];
  /** 必须验证过（跑过测试 / 类型检查）。 */
  requireVerification?: boolean;
  /** 必须跑过 lint（项目有 lint 时才有意义，默认不要求）。 */
  requireLint?: boolean;
  /** 必须用过计划（工具调用或提示词里带计划）。 */
  requirePlan?: boolean;
  /** 工具调用次数上限：超出算这一项没过（效率指标）。 */
  maxToolCalls?: number;
}

export interface TrajectoryScore {
  /** 0 到 1：通过的检查项占比。 */
  score: number;
  /** 全部检查项都过才算通过。 */
  passed: boolean;
  items: { name: string; ok: boolean; detail: string }[];
}

/**
 * 看起来像「跑验证」的命令。
 *
 * lint 不在这里：以前把 lint 也算成「验证过」，而验证器自己从不跑 lint ——
 * 台账显示「验证过」时，lint 其实从没执行过。lint 单独一项（`looksLikeLint`）。
 */
const VERIFICATION_PATTERNS = [
  /\btest\b/i,
  /\btypecheck\b/i,
  /\bvitest\b/i,
  /\bjest\b/i,
  /\bpytest\b/i,
  /\bcheck\b/i,
];

/** 看起来像「跑 lint」的命令。 */
const LINT_PATTERNS = [/\blint\b/i, /\beslint\b/i, /\bbiome\b/i, /\bclippy\b/i];

/** 计划相关的工具名。 */
const PLAN_TOOLS = new Set(['plan_update', 'plan_task']);

export function looksLikeVerification(args: string): boolean {
  return VERIFICATION_PATTERNS.some((pattern) => pattern.test(args));
}

export function looksLikeLint(args: string): boolean {
  return LINT_PATTERNS.some((pattern) => pattern.test(args));
}

export function usesPlan(facts: TrajectoryFacts): boolean {
  if (facts.toolCalls.some((call) => PLAN_TOOLS.has(call.name))) return true;
  return facts.systemPrompts.some((prompt) => prompt.includes('当前计划'));
}

/** 按评分项给一条轨迹打分。 */
export function scoreTrajectory(facts: TrajectoryFacts, rubric: TrajectoryRubric): TrajectoryScore {
  const items: TrajectoryScore['items'] = [];

  for (const expected of rubric.expectFiles ?? []) {
    const content = facts.files[expected.path];
    const exists = content !== undefined;
    const contains = !expected.contains || (content?.includes(expected.contains) ?? false);
    items.push({
      name: `产出 ${expected.path}`,
      ok: exists && contains,
      detail: !exists
        ? '文件不存在'
        : contains
          ? '内容符合预期'
          : `文件在，但不含「${expected.contains}」`,
    });
  }

  if (rubric.expectText) {
    const answered = facts.finalText.includes(rubric.expectText);
    items.push({
      name: '回复里给出了关键结论',
      ok: answered,
      detail: answered ? '结论在回复里' : `回复里没有「${rubric.expectText}」`,
    });
  }

  if (rubric.expectTools?.length) {
    const missing = rubric.expectTools.filter(
      (name) => !facts.toolCalls.some((call) => call.name === name),
    );
    items.push({
      name: `用到工具 ${rubric.expectTools.join('、')}`,
      ok: missing.length === 0,
      detail: missing.length ? `没用：${missing.join('、')}` : '都用到了',
    });
  }

  if (rubric.forbidTools?.length) {
    const used = rubric.forbidTools.filter((name) =>
      facts.toolCalls.some((call) => call.name === name),
    );
    items.push({
      name: `不该出现 ${rubric.forbidTools.join('、')}`,
      ok: used.length === 0,
      detail: used.length ? `出现了：${used.join('、')}` : '没有出现',
    });
  }

  if (rubric.requireVerification) {
    const ran = facts.toolCalls.some((call) => looksLikeVerification(call.args));
    items.push({
      name: '跑过测试或类型检查',
      ok: ran,
      detail: ran ? '跑过检查命令' : '没有跑过任何测试 / 类型检查命令',
    });
  }

  if (rubric.requireLint) {
    const ran = facts.toolCalls.some((call) => looksLikeLint(call.args));
    items.push({
      name: '跑过 lint',
      ok: ran,
      detail: ran ? '跑过 lint 命令' : '没有跑过 lint',
    });
  }

  if (rubric.requirePlan) {
    const planned = usesPlan(facts);
    items.push({
      name: '用了计划',
      ok: planned,
      detail: planned ? '计划在轨迹里' : '没有计划',
    });
  }

  if (rubric.maxToolCalls !== undefined) {
    const count = facts.toolCalls.length;
    items.push({
      name: `工具调用不超过 ${rubric.maxToolCalls} 次`,
      ok: count <= rubric.maxToolCalls,
      detail: `实际 ${count} 次`,
    });
  }

  if (!items.length) {
    // 没有评分项等于没评：不给出「满分」的假象。
    return {
      score: 0,
      passed: false,
      items: [{ name: '没有评分项', ok: false, detail: '评分项是空的' }],
    };
  }

  const passed = items.filter((item) => item.ok).length;
  return {
    score: passed / items.length,
    passed: passed === items.length,
    items,
  };
}

/**
 * 从会话与工作区里收集轨迹事实。
 *
 * 文件读的是工作区里**真实存在**的东西：模型说「写好了」但文件没落盘，
 * 这里就看不到它 —— 这正是要抓的「宣称完成但没产出」。
 */
export function collectTrajectoryFacts(
  session: AgentSession,
  workspaceDir: string,
): TrajectoryFacts {
  const toolCalls: TrajectoryToolCall[] = [];
  const systemPrompts: string[] = [];
  let finalText = '';
  for (const message of session.messages) {
    if (message.role === 'system') {
      systemPrompts.push(typeof message.content === 'string' ? message.content : '');
      continue;
    }
    if (message.role !== 'assistant') continue;
    const content = message.content;
    if (typeof content === 'string') {
      finalText = content;
      continue;
    }
    for (const block of content) {
      if (block.type === 'toolCall')
        toolCalls.push({
          name: block.name,
          args: JSON.stringify(block.arguments ?? {}),
        });
      else if (block.type === 'text') finalText = block.text;
    }
  }
  const files: Record<string, string> = {};
  const walk = (dir: string, depth: number) => {
    if (depth > 6) return;
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path, depth + 1);
      else if (entry.isFile()) {
        try {
          files[relative(workspaceDir, path).replace(/\\/g, '/')] = readFileSync(path, 'utf8');
        } catch {
          // 读不到就当没有这个文件。
        }
      }
    }
  };
  walk(workspaceDir, 1);
  return { toolCalls, finalText, files, systemPrompts };
}

// ---------------------------------------------------------------------------
// 多次与跨场景的聚合
// ---------------------------------------------------------------------------

/**
 * 一个场景跑几遍取中位数。
 *
 * 单次跑出来的分有偶然性：模型这次没绕远路、下次绕了。拿一次样本比上一次，
 * 涨跌多半是噪声而不是变好变坏 —— 三个样本的中位数才是信号。N=3 是成本与稳定性的折中。
 */
export const EVAL_REPEATS = 3;

/** 中位数：偶数个样本取中间两个的平均。 */
export function medianScore(scores: number[]): number {
  if (!scores.length) return 0;
  const sorted = [...scores].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/**
 * 跨场景聚合分：各场景中位数的平均。
 *
 * 单个场景只有几项检查，翻一项就是 0.2 —— 真实退步 0.15 反而被放行，噪声与信号同量级。
 * 十个场景平均之后细一个量级，退步才看得出来。
 */
export function aggregateScore(perScenario: number[]): number {
  if (!perScenario.length) return 0;
  return perScenario.reduce((sum, score) => sum + score, 0) / perScenario.length;
}

/** 聚合分在台账里的场景名：一条特殊记录，记这一轮所有场景的平均分。 */
export const AGGREGATE_SCENARIO = '__aggregate__';

// ---------------------------------------------------------------------------
// 台账：每次评估一行，可跨版本比较
// ---------------------------------------------------------------------------

export interface EvalLedgerEntry {
  ts: string;
  scenario: string;
  mode: 'mock' | 'live' | 'feedback';
  /** 跑的时候的版本号（读应用版本，写台账时带上）。 */
  version: string;
  score: number;
  passed: boolean;
  /** 自动打分明细（人可读）。 */
  detail?: string;
  /** 人工反馈的备注。 */
  note?: string;
}

function ledgerPath(root: string): string {
  return join(root, 'eval', 'history.jsonl');
}

/** 追加一条评估记录（人工反馈也走这里，mode=feedback）。 */
export function appendEvalEntry(root: string, entry: EvalLedgerEntry): void {
  const path = ledgerPath(root);
  mkdirSync(join(root, 'eval'), { recursive: true });
  appendFileSync(path, `${JSON.stringify(entry)}\n`, 'utf8');
}

export function readEvalLedger(root: string): EvalLedgerEntry[] {
  const path = ledgerPath(root);
  if (!existsSync(path)) return [];
  const entries: EvalLedgerEntry[] = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      entries.push(JSON.parse(trimmed) as EvalLedgerEntry);
    } catch {
      // 坏行跳过：台账是追加写的，断电会留半截。
    }
  }
  return entries;
}

/** 某个场景最近一次的成绩（回归对比用）。 */
export function latestEvalEntry(root: string, scenario: string): EvalLedgerEntry | undefined {
  return readEvalLedger(root)
    .filter((entry) => entry.scenario === scenario && entry.mode !== 'feedback')
    .at(-1);
}
