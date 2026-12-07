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
  /** 这一步有没有失败（工具报错，或命令退出码非 0）。 */
  failed?: boolean;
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

/**
 * 多档评分项的一档。
 *
 * 判据与 rubric 同名的那几项一致 —— 一档就是「这些条件都满足」。
 */
export interface RubricLevel {
  /** 达成这一档的分数（0 到 1）。 */
  score: number;
  /** 这一档的说明：什么算这一档。 */
  description: string;
  /** 必须产出的文件。 */
  expectFiles?: { path: string; contains?: string }[];
  /** 最终回复里必须出现的结论。 */
  expectText?: string;
  /** 必须出现过的工具。 */
  expectTools?: string[];
  /** 必须验证过（跑过测试 / 类型检查）。 */
  requireVerification?: boolean;
  /** 必须用过计划。 */
  requirePlan?: boolean;
  /** 工具调用次数上限。 */
  maxToolCalls?: number;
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
  /**
   * 多档达成度：一条评分项带若干档，打分时取轨迹实际达成的那一档。
   *
   * 布尔项只能答「有 / 没有」，多档项能答「做到什么程度」——
   * 同一件事做了一半和做完了，分不该一样。
   */
  levels?: RubricLevel[];
}

export interface TrajectoryScore {
  /** 0 到 1：各项达成度的平均（布尔项算 1 或 0，多档项算达成那一档的分数）。 */
  score: number;
  /** 全部检查项都过才算通过。 */
  passed: boolean;
  items: {
    name: string;
    /** 这一项有没有完全达成。 */
    ok: boolean;
    detail: string;
    /** 这一项的达成度（0 到 1）；布尔项不写，按 ok 算 1 或 0。 */
    score?: number;
  }[];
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

/** 文件在不在、内容对不对（产出类判据两处都要用，免得两套口径）。 */
function fileSatisfies(
  facts: TrajectoryFacts,
  expected: { path: string; contains?: string },
): boolean {
  const content = facts.files[expected.path];
  if (content === undefined) return false;
  return !expected.contains || content.includes(expected.contains);
}

/** 这一档的判据是否全部满足。 */
function levelReached(facts: TrajectoryFacts, level: RubricLevel): boolean {
  if (level.expectFiles?.some((expected) => !fileSatisfies(facts, expected))) return false;
  if (level.expectText && !facts.finalText.includes(level.expectText)) return false;
  if (level.expectTools?.some((name) => !facts.toolCalls.some((call) => call.name === name)))
    return false;
  if (
    level.requireVerification &&
    !facts.toolCalls.some((call) => looksLikeVerification(call.args))
  )
    return false;
  if (level.requirePlan && !usesPlan(facts)) return false;
  if (level.maxToolCalls !== undefined && facts.toolCalls.length > level.maxToolCalls) return false;
  return true;
}

/**
 * 轨迹实际达成的那一档。
 *
 * 一档的判据只是「条件全满足」，所以好几档可能同时成立 —— 取分数最高的，
 * 同分取靠后的（作者通常把更严的档写在后面）。
 */
export function achievedLevel(
  facts: TrajectoryFacts,
  levels: RubricLevel[],
): RubricLevel | undefined {
  let best: RubricLevel | undefined;
  for (const level of levels) {
    if (!levelReached(facts, level)) continue;
    if (!best || level.score >= best.score) best = level;
  }
  return best;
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
      ok: fileSatisfies(facts, expected),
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

  if (rubric.levels?.length) {
    const level = achievedLevel(facts, rubric.levels);
    items.push({
      name: '达成度',
      ok: level?.score === 1,
      score: level?.score ?? 0,
      detail: level ? `达成「${level.description}」（${level.score}）` : '没有达到任何一档',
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

  const total = items.reduce((sum, item) => sum + (item.score ?? (item.ok ? 1 : 0)), 0);
  return {
    score: total / items.length,
    passed: items.every((item) => item.ok),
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
  /** 工具调用 id → 那次调用：工具结果晚于助手消息，只能回头把失败标回调用上。 */
  const callsById = new Map<string, TrajectoryToolCall>();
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
      if (block.type === 'toolCall') {
        const call: TrajectoryToolCall = {
          name: block.name,
          args: JSON.stringify(block.arguments ?? {}),
        };
        toolCalls.push(call);
        callsById.set(block.id, call);
      } else if (block.type === 'text') finalText = block.text;
    }
  }
  // 验证过没过、工具有没有报错，只看得到工具结果。
  for (const message of session.messages) {
    if (message.role !== 'toolResult' || !message.isError) continue;
    const call = callsById.get(message.toolCallId);
    if (call) call.failed = true;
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

/** 一次运行里第一次需要人工干预的位置。 */
export interface TrajectoryIntervention {
  /** 第几步（工具调用序号，从 1 开始）。 */
  step: number;
  /** 为什么需要人接手。 */
  reason: string;
}

/**
 * 第一次需要人工干预的位置；整条轨迹都没需要就返回 undefined。
 *
 * 只认「没人来就过不去」的时刻：验证命令没过且模型后面也没自己跑通（人得来看），
 * 以及工具连着失败两次（模型在同一处打转，接不上了）。
 * 评测本身跑挂是运行期的错，不在轨迹里 —— 那由调用方单独记。
 */
export function firstIntervention(facts: TrajectoryFacts): TrajectoryIntervention | undefined {
  const calls = facts.toolCalls;
  const candidates: TrajectoryIntervention[] = [];
  for (let index = 0; index < calls.length; index += 1) {
    const call = calls[index];
    if (!call?.failed || !looksLikeVerification(call.args)) continue;
    // 模型后面自己把验证跑通了，就不用人介入。
    const recovered = calls
      .slice(index + 1)
      .some((later) => looksLikeVerification(later.args) && !later.failed);
    if (!recovered) candidates.push({ step: index + 1, reason: '验证命令没过，模型自己也没跑通' });
  }
  for (let index = 1; index < calls.length; index += 1) {
    if (calls[index]?.failed && calls[index - 1]?.failed)
      candidates.push({ step: index + 1, reason: '连续两次工具调用失败：模型在同一处卡住' });
  }
  return candidates.sort((a, b) => a.step - b.step)[0];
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
  /**
   * 第一次需要人工干预的位置：第几步 + 为什么。
   *
   * 这一轮没有需要干预就写 null；老行没有这个字段，读出来当作没有。
   */
  intervention?: { step: number; reason: string } | null;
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
