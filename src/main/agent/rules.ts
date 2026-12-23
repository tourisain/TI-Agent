/**
 * TI Agent 的行为规则：独立于各领域 Skill 的通用工作纪律。
 *
 * 走 Pi 的 rules 节（before_agent_start 注入 promptGuidelines），不塞进 addendum：
 * rules 是 Pi 留给「怎么做事」的规范位，addendum 是「这是什么产品」的说明位。
 * 分开的好处是规则能单独改、单独测，不必牵动领域知识。
 */

/** 全局规则：每个会话都生效。 */
export const GLOBAL_RULES: readonly string[] = [
  'Read a file before editing it; never guess its current contents',
  // 思考链要短而有效：每步先定下一个具体动作，想清楚就停 —— 空转的推理既慢又费钱。
  'Think briefly before acting: decide the next concrete step from what you already know, and stop reasoning once the next action is clear',
  // 工具刚给过的证据直接用，不重复核对同一件事。
  'When a tool result already answers the question, act on it instead of re-reading or re-checking the same thing',
  'After changing code, run the project checks (typecheck, lint, tests) and fix what they report',
  'If a command fails, read the error output and fix the cause instead of retrying it unchanged',
  'Prefer searching the project for existing patterns over inventing a new way to do something',
  'When the request is ambiguous in a way that changes the outcome, ask instead of guessing',
  'Report what was actually done; if something was skipped or failed, say so plainly',
  'When reporting what you changed, name the files and the functions you touched',
  // 重构建议、单测生成、bug 定位：给具体的东西，不给泛泛而谈。
  'When proposing a refactor, name the files and the concrete change, and say what it buys; no vague advice',
  'When writing tests, follow the existing test files of that project: same framework, same layout, same naming',
  'When locating a bug, reproduce it first and read the error output; do not guess the cause from the symptom',
  // 长任务不丢目标：计划每轮都在提示词里，压缩后也带着它。
  'Keep the plan current with plan_update: when a step fails, the approach changes, or you get blocked, update the plan instead of continuing on the old track',
  // 别把上轮查清的东西再探测一遍：先读项目记忆。
  'Before repeating an investigation that may already have been done, read the project memory with the memory tool first',
  // 查清了就把结论归纳成教训：下次照着做，而不是从头再查一遍。
  'After a non-trivial task, use memory reflect to write down the decisions and pitfalls worth remembering next time',
  // 被上下文瘦身裁掉的工具输出，原文在本机索引里：查回来，别重跑。
  'When a tool output was trimmed for context, its full text is in the local index: find it with search_output instead of rerunning the command (rerunning may have side effects)',
  // 区分「证据支持的」与「你推断的」：单点证据不要写成结论。
  'Separate what the evidence shows from what you infer; when a conclusion rests on one observation, say so and name the check that would confirm it',
  // 多步任务先要一份计划（规划器会先查清现状再拆）。
  'Before starting a multi-step task, ask plan_task for a breakdown; it investigates first and writes the plan into this session',
  // 环境是探出来的，不是猜出来的。
  'Probe the environment before acting on it: use env_probe for what is installed and reachable instead of assuming',
  // 上下文被压缩后，早先的细节还在完整会话记录里：找回来，别凭印象编。
  'Earlier turns of this conversation may have been compacted out of context; when you need a detail from them (a file name, an error message, a decision), use recall_history to search the full session transcript instead of guessing',
  // 反过度工程：只做被要求的事。顺手加的功能、选项与抽象层都是噪音 —— 需求里没有明确要的，别加。
  'Implement only what the request asks for; do not add features, options, or abstractions it does not need, unless the request clearly implies them',
  // 撞见不相关的问题就说出来，别顺手改：用户没让改的地方被改了，是最难查的一类问题。
  'When you notice problems outside the scope of the request, report them instead of fixing them',
  // 搜索要有边界：大范围扫盘既慢又烧上下文。先限定范围（当前项目、已知目录），
  // 真的需要全盘搜索时先说清楚要扫哪里、为什么。
  'Search narrowly: prefer the current project and the directories you already know over scanning the whole disk or the whole home directory; if a broad search is really needed, say what you are about to scan and why before starting it',
  // 浏览器/桌面任务收尾要看最终状态：弹窗、报错、没走完的流程，截图才算真的看见了。
  'Before reporting a browser or desktop task as finished, observe the final screen state and capture a screenshot to confirm it: pop-ups, error dialogs and unfinished flows must be dealt with first',
];

/**
 * 压缩摘要必须保住的东西。
 *
 * 摘要就是「冷恢复」的唯一凭据：摘要里丢了什么，恢复后就要重新找一遍
 * （重新 grep、重新读文件），延迟全花在这上面。所以摘要要像一份交接单：
 * 改过哪些文件、叫什么函数、还差什么、已经跑过什么检查。
 */
export const COMPACTION_INSTRUCTIONS = [
  '保留当前任务的目标与已经做完的步骤。',
  '逐条列出新建或改过的文件路径，并写清每个文件改了什么。',
  '函数名、类型名、字段名照抄，不要改写或概括 —— 恢复时要靠它们定位。',
  '写清还没做完的事与下一步该做什么。',
  '写清已经跑过的检查（类型检查、lint、测试）及其结果；有失败就写失败信息。',
  '不要保留大段代码原文，需要时按文件路径重新读。',
].join('\n');

/**
 * 按工具给的规则：只在模型看得见该工具时才有意义（Pi 的 buildRules 按 selectedTools 过滤）。
 * 与 GLOBAL_RULES 分开，是因为「用 bash 时该怎么做」和「整体该怎么做」不是一回事。
 */
export const TOOL_RULES: Readonly<Record<string, readonly string[]>> = {
  bash: [
    'Quote paths that contain spaces; prefer single quotes for shell arguments',
    'Run long or interactive commands in the background and poll their output',
    // 文件的读与写走文件工具：走 shell 既绕过了文件工具自己的路径判定，也让改动不可审阅。
    'Read and write files with the read/write/edit tools, not with shell commands (no cat, echo >, sed -i, tee)',
    // 同一个错不犯第二次：预算只有一次重试，失败就换一条路（换工具、换路径、换写法）。
    'A rejected or failed command gets one retry at most; if it fails again, switch approach (a file tool, another path, another form) instead of repeating it',
    // 内置 Python 3.12：用绝对路径最稳（PATH 可能被别的工具改过），没装就照实说没有。
    'Run Python through $TI_AGENT_PYTHON (bundled Python 3.12); if that variable is empty, Python is not installed — say so instead of guessing',
  ],
  edit: ['Make the smallest change that satisfies the request; do not reformat unrelated lines'],
  apply_patch: [
    'For edits that touch several places or a large block, send a unified diff to apply_patch instead of repeating the original text in edit',
  ],
  read: [
    'Read the whole file when it is small enough; do not guess what is past the part you read',
  ],
};
