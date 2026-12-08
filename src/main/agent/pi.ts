/** Pi Coding Agent 接线：内核就是 pi-coding-agent SDK；这里只做加载、提供商注册与按 cwd 建会话，工具与会话树仍归 Pi。 */
import { app } from 'electron';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type {
  AgentSession,
  ExtensionAPI,
  PackageSource,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type { Model } from '@earendil-works/pi-ai';
import type { StoredLlmProvider } from '../credentials';
import { llmModelSettings, LLM_DEFAULT_CONTEXT_WINDOW } from '../../shared/llm-presets';
import { authTokenFor } from '../../shared/llm';
import type { ContextBudgetTier } from '../../shared/settings';
import { modelContextWindow, modelCost, modelThinking } from './model-capabilities';
import { planContextWindow } from './context-budget';
import { GLOBAL_RULES, TOOL_RULES } from './rules';
import { skillBlocked } from './skill-scan';
import { contextPruneExtension } from './context-prune';
import { withTiIdentity } from './identity';

type Sdk = typeof import('@earendil-works/pi-coding-agent');

/**
 * Skill 描述进提示词的长度上限（字符）。
 *
 * Pi 把每个 skill 的 description 全文拼进 system 消息，不截断：18 个 skill 就能吃掉
 * 6.8 KB，占 system 消息的 47%。截短后，描述仍够模型判断「该不该用这个 skill」
 * （正文仍按需 read 全文），提示词少掉一大块。
 */
const SKILL_DESCRIPTION_LIMIT = 200;

/** Pi 拼进 XML 时会转义这些字符，一个字符会变 4~6 个（`&` → `&amp;`）。 */
const XML_ESCAPED = /[&<>"']/;

/** 转义后的近似长度：普通字符 1，被转义的字符按 5 算（`&quot;` 之类最长 6）。 */
function escapedLength(text: string): number {
  let length = 0;
  for (const char of text) length += XML_ESCAPED.test(char) ? 6 : 1;
  return length;
}

/** 把描述压到上限内：按转义后的长度判断与截断。 */
export function clampSkillDescription(description: string): string {
  if (escapedLength(description) <= SKILL_DESCRIPTION_LIMIT) return description;
  // 逐字累加到上限就停：留出 `…` 与转义膨胀的余量。
  let length = 0;
  let cut = '';
  for (const char of description) {
    const size = XML_ESCAPED.test(char) ? 6 : 1;
    if (length + size > SKILL_DESCRIPTION_LIMIT - 8) break;
    length += size;
    cut += char;
  }
  return `${cut.trimEnd()}…`;
}

let sdk: Promise<Sdk> | undefined;
/** Pi 包是纯 ESM：主进程 CJS 产物只能动态 import。 */
export function loadPi(): Promise<Sdk> {
  sdk ??= import('@earendil-works/pi-coding-agent');
  return sdk;
}

/** Pi 的全局目录（auth/models/settings/skills/bin）：放在应用数据下，与用户的 ~/.pi 隔离。 */
export function piAgentDir(): string {
  return join(app.getPath('userData'), 'pi');
}

/** 会话文件目录：内核把每个会话的完整正文写成 JSONL 放在这里。 */
export function piSessionsDir(): string {
  return join(piAgentDir(), 'sessions');
}

/** 每个 TI Agent 提供商注册成独立的 Pi 提供商：鉴权按名字查，共用一个名字时各会话的地址与密钥会互相覆盖。 */
const piProviderName = (provider: StoredLlmProvider) => `tiAgent-${provider.id}`;

/** 会话的模型选择：提供商连同其中的一个模型与推理档位。 */
export interface SessionModel {
  provider: StoredLlmProvider;
  model: string;
  effort: string | null;
}

/** TI Agent 档位 → Pi ThinkingLevel；超出 Pi 档位集的扩展档位挂到最高档。 */
function thinkingLevel(effort: string | undefined) {
  if (!effort || effort === 'none') return 'off' as const;
  const known = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
  return (known as readonly string[]).includes(effort)
    ? (effort as (typeof known)[number])
    : ('max' as const);
}

/**
 * 这个模型这一轮能用多少上下文：用户手填 > 预算档位 ∩ 模型真实窗口 > 默认 256K。
 *
 * 预算档位是上限，不是许愿：目录里 1M 的模型在 512K 档下只给 512K，
 * 目录里没有的模型仍按 256K 走（假装支持 6M 只会换来服务端的 400）。
 */
function contextWindowFor(
  provider: StoredLlmProvider,
  modelId: string,
  configured: number | undefined,
  tier: ContextBudgetTier,
): number {
  return planContextWindow({
    configured,
    modelWindow: modelContextWindow(modelId, provider.presetId),
    tier,
  }).window;
}

/** 把会话选中的提供商注册成 Pi 的 OpenAI 兼容提供商，返回其中的模型与思考档位。 */
export async function resolveModel(
  { provider, model: modelId, effort }: SessionModel,
  contextBudget: ContextBudgetTier = '256k',
) {
  const runtime = await modelRuntime();
  const capability = modelThinking(modelId, provider.presetId);
  const reasoning = capability
    ? capability.reasoning
    : llmModelSettings(provider, modelId).effortLevels.length > 0;
  const name = piProviderName(provider);
  runtime.registerProvider(name, {
    baseUrl: provider.baseUrl.replace(/\/+$/, ''),
    api: 'openai-completions',
    // 本地端点没有密钥时给占位串：服务端默认忽略鉴权头，发空 Bearer 反而会被拒。
    apiKey: authTokenFor(provider),
    models: provider.models.map((id) => {
      const model = llmModelSettings(provider, id);
      const cap = modelThinking(id, provider.presetId);
      // 这一轮能带多少历史：用户手填 > 预算档位 ∩ 模型真实窗口 > 默认 256K。
      const window = contextWindowFor(provider, id, model.contextWindow, contextBudget);
      return {
        id,
        name: id,
        reasoning: cap ? cap.reasoning : model.effortLevels.length > 0,
        // 模型目录里的档位映射：内核据此把档位换成服务商实际认的值，不支持的档位不会发出去。
        ...(cap?.levelMap ? { thinkingLevelMap: cap.levelMap } : {}),
        input: ['text', 'image'],
        // 单价取模型目录里的官方费率（每百万 token）：内核据此自己算本会话花费，
        // 用户不用再手填一张价格表。目录里没有的模型按 0 算（不计费，不显示钱）。
        cost: modelCost(id, provider.presetId) ?? {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
        },
        contextWindow: window,
        // 最大输出必须小于上下文窗口：窗口跟着模型真实值走（小窗口模型）时，
        // 内核默认的 32000 会越界，这里按窗口收一收。
        maxTokens: Math.max(1024, Math.min(model.maxOutputTokens ?? 32000, window - 1024)),
        // 采样参数按模型配置透传：OpenAI 兼容适配器会把它原样并进请求体。
        ...(model.temperature !== undefined
          ? { samplingParams: { temperature: model.temperature } }
          : {}),
        // 开推理后 Pi 会把指令消息的 role 写成 OpenAI 专有的 developer，而 TI Agent 的提供商
        // （DeepSeek/智谱/MiniMax 与自定义网关）只认 system，会直接 422 invalid_request_error。
        // Pi 的自动识别靠提供商标识或 baseUrl 里的厂商域名，TI Agent 的提供商名是 ti-<id>，
        // 识别不出来，只能显式关掉；system 是所有 OpenAI 兼容端点都接受的角色。
        compat: {
          supportsDeveloperRole: false,
          // 端点认 Anthropic 风格 cache_control 时才发缓存断点：认的端点按约十分之一的价
          // 计费提示词前缀；不认的端点收到这个字段会直接报错，所以只能由用户按网关开。
          ...(provider.cacheControl ? { cacheControlFormat: 'anthropic' as const } : {}),
          // 思考参数在请求体里的形状随厂商而异（thinking.type / reasoning_effort），按目录给。
          ...(cap?.thinkingFormat ? { thinkingFormat: cap.thinkingFormat } : {}),
          ...(cap?.supportsReasoningEffort !== undefined
            ? { supportsReasoningEffort: cap.supportsReasoningEffort }
            : {}),
          ...(cap?.requiresReasoningContent
            ? { requiresReasoningContentOnAssistantMessages: true }
            : {}),
        },
      };
    }),
  });
  const model = runtime.getModel(name, modelId) as Model<'openai-completions'> | undefined;
  if (!model) throw new Error('模型不在当前提供商的模型列表中');
  return { model, thinking: reasoning ? thinkingLevel(effort ?? undefined) : ('off' as const) };
}

let runtimePromise: ReturnType<Sdk['ModelRuntime']['create']> | undefined;
async function modelRuntime() {
  const pi = await loadPi();
  runtimePromise ??= pi.ModelRuntime.create({
    authPath: join(piAgentDir(), 'auth.json'),
    modelsPath: join(piAgentDir(), 'models.json'),
  });
  return runtimePromise;
}

/** path 是否在 dir 里面（不含 dir 本身）。 */
export function isInside(path: string, dir: string): boolean {
  const rest = relative(resolve(dir), resolve(path));
  if (rest === '' || isAbsolute(rest)) return false;
  // 不能用 startsWith('..') 一刀切：`..foo` 是合法子目录名，那样会把它误判成外部。
  const separator = process.platform === 'win32' ? '\\' : '/';
  return rest !== '..' && !rest.startsWith(`..${separator}`);
}

export interface OpenSessionInput {
  cwd: string;
  file?: string;
  selection: SessionModel;
  /** 追加到 Pi 默认系统提示之后（ti 命令说明）。放这里的内容都是静态的，留在缓存前缀里。 */
  appendSystemPrompt: string[];
  /**
   * 动态内容（项目上下文、用户自定义指令）：随会话变化，不能进缓存前缀。
   * 经 before_agent_start 钩子放进自定义节 —— Pi 把自定义节排在所有内置节之后。
   */
  dynamicSections?: Record<string, string>;
  customTools: ToolDefinition[];
  /** 平台 Bash 路径（与终端同源）。 */
  shellPath: string;
  /** bash 每条命令前置的脚本（ti 函数定义）。远程会话不注入。 */
  commandPrefix?: string;
  skillPaths: string[];
  /** 远端会话用：Pi 在本机读不到 AGENTS.md（cwd 是远端路径），由调用方注入远端内容。 */
  agentsFilesOverride?: (base: { agentsFiles: { path: string; content: string }[] }) => {
    agentsFiles: { path: string; content: string }[];
  };
  /** 上下文策略（试验功能）：自动压缩的余量与保留量；由调用方读好传进来（内核层不碰数据库）。 */
  compaction?: { reserveTokens: number; keepRecentTokens: number };
  disabledSkills: ReadonlySet<string>;
  /** 按 SKILL.md 绝对路径停用的 Skill：项目与 Pi package 里的同名 Skill 互不影响。 */
  disabledSkillPaths?: ReadonlySet<string>;
  /** 内置 Skill 的 SKILL.md 路径：安全扫描跳过它们（自己写的技能里本来就有这类措辞）。 */
  trustedSkillPaths?: ReadonlySet<string>;
  /**
   * 按名称开关的全局 Skill 目录（内置、本机目录、Pi 自己的 skills 目录、远端镜像）；不在这些目录里
   * 的（项目与包里的）按路径开关。Pi 在 skillsOverride 里还没给 Skill 贴上最终的来源标签，只能按路径分。
   */
  globalSkillDirs: string[];
  /** 按名称停用的 prompt 模板（来自 Pi package）。 */
  disabledPrompts?: ReadonlySet<string>;
  disabledTools: string[];
  /** 已启用的 Pi packages（设置 › 插件 › Packages）；为空时不加载任何包。 */
  packages?: PackageSource[];
  /** 上下文预算档位（这一轮能带多少历史）：由调用方读好传进来，内核层不碰数据库。 */
  contextBudget?: ContextBudgetTier;
  /**
   * 目录信任：false 时 Pi 跳过项目的 .pi/settings.json、.pi/mcp.json、.pi/extensions、
   * .pi/skills、.pi/prompts、.pi/themes 与祖先的 .agents/skills，以及项目 SYSTEM.md。
   * 缺省 true —— 没接信任判定的调用方（检测、清单）行为不变。
   */
  projectTrusted?: boolean;
  /** 会话状态节（当前计划等）：每轮由钩子现取一次，内核层不碰数据库。 */
  sessionState?: () => string | undefined;
  npmCommand?: string[];
}

/**
 * 行为规则扩展：把 TI Agent 的通用工作纪律注入 Pi 的 rules 节。
 *
 * 走 before_agent_start 而不是 appendSystemPrompt：rules 是 Pi 留给「怎么做事」的规范位，
 * 与 addendum（产品说明）、skills（领域知识）各归其位，改规则不必牵动别的。
 *
 * 同一个钩子还负责改身份：Pi 的开场白写死了 pi，用户问「你是什么」模型就自称 Pi。
 * Pi 不允许覆盖 preamble 节，只能把整段提示词换掉再交回去（见 identity.ts）。
 */
/**
 * 压缩摘要的 token 预算：窗口的四分之一（内核的上限是它的 0.8 倍）。
 *
 * 小窗口模型仍按内核默认值走 —— 摘要加保留的近期消息要装得下窗口。
 */
export function compressionSummaryBudget(contextWindow: number): number {
  return Math.max(16_384, Math.floor(contextWindow / 4));
}

/**
 * 压缩时把摘要预算调大。
 *
 * 内核把「摘要 token 上限」与「触发阈值留多少余量」绑在同一个 reserveTokens 上
 * （上限 = 0.8 × reserveTokens）：默认 16384 意味着 256K 窗口里只有约 13K token
 * 的摘要，要顶替 250K 的历史。压缩已经触发过了，这里只把摘要预算调大 ——
 * 触发阈值与切分点在 prepareCompaction 时就定了，不受影响。
 */
export function raiseSummaryBudget(
  preparation: { settings: { reserveTokens: number } },
  budget: number,
): void {
  if (preparation.settings.reserveTokens < budget) preparation.settings.reserveTokens = budget;
}

function rulesExtension(
  dynamicSections?: Record<string, string>,
  sessionState?: () => string | undefined,
  summaryBudgetTokens?: number,
) {
  return {
    name: 'ti-agent-rules',
    factory: (api: ExtensionAPI) => {
      api.on('before_agent_start', (event) => {
        const options = event.systemPromptOptions;
        options.promptGuidelines = [...options.promptGuidelines, ...GLOBAL_RULES];
        for (const [tool, rules] of Object.entries(TOOL_RULES)) {
          options.toolGuidelines[tool] = [...(options.toolGuidelines[tool] ?? []), ...rules];
        }
        // 动态内容进自定义节：Pi 把自定义节排在所有内置节之后，
        // 所以它变了也不会毁掉前面 skills 等节的缓存前缀。
        for (const [name, content] of Object.entries(dynamicSections ?? {})) {
          if (content) options.sections[name] = content;
        }
        // 会话状态（当前计划等）：每轮现取一次 —— 计划在会话中途会变，
        // 写死在装配时的内容下轮就是旧的，长任务照样会丢目标。
        // 节名必须是小写 ASCII（内核按这个规则收自定义节），内容可以是中文。
        const state = sessionState?.();
        if (state) options.sections['session_state'] = state;
        // 身份：读取的是当前提示词的渲染结果（含上面的规则与动态节），换掉内核身份再交回去。
        return { systemPrompt: withTiIdentity(event.systemPrompt) };
      });
      /**
       * 压缩摘要的 token 预算（见 raiseSummaryBudget）。
       */
      api.on('session_before_compact', (event) => {
        if (!summaryBudgetTokens) return;
        raiseSummaryBudget(event.preparation, summaryBudgetTokens);
      });
    },
  };
}

/**
 * 包里的扩展经 registerMcpServer 注册的服务器，要靠 Pi 的 MCP 扩展去连，工具默认以 codemode 暴露。
 * CLI 自带这三个扩展，SDK 会话不带：只在启用了包时补上，不启用包的会话与之前完全一致。
 * MCP 扩展给空配置、不读任何 mcp.json（TI Agent 自己的 MCP 由 mcp.ts 管理）；replaceable 让包自带的
 * 同类扩展（别的 MCP 客户端）接管。日志写进 TI Agent 的 Pi 目录；OAuth 凭据存储 Pi 不导出构造方式，
 * 仍在 Pi 的默认目录，只有需要 OAuth 的 HTTP 服务器会用到。
 */
function packageRuntimeExtensions(pi: Sdk, agentDir: string) {
  return [
    { name: 'codemode', factory: pi.createCodemodeExtension(), replaceable: true },
    { name: 'tool-search', factory: pi.createToolSearchExtension(), replaceable: true },
    {
      name: 'mcp',
      factory: pi.createMcpExtension({
        loadConfig: () => ({ servers: [], errors: [] }),
        logPath: join(agentDir, 'mcp.log'),
      }),
      replaceable: true,
    },
  ];
}

export async function openPiSession(input: OpenSessionInput): Promise<AgentSession> {
  const pi = await loadPi();
  const runtime = await modelRuntime();
  const { model, thinking } = await resolveModel(input.selection, input.contextBudget ?? '256k');
  const agentDir = piAgentDir();
  // 目录信任在建 SettingsManager 时就要定下来：项目设置、项目包与项目扩展都按它取舍，
  // 之后再改只能整条会话重建。
  const settingsManager = pi.SettingsManager.inMemory(
    {
      shellPath: input.shellPath,
      shellCommandPrefix: input.commandPrefix,
      defaultTools: ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls'],
      // 上下文策略（试验功能）：自动压缩的余量与保留量由调用方读好传进来。
      ...(input.compaction ? { compaction: input.compaction } : {}),
      // 缓存预热：Pi 在条目 TTL 到期前重发一次请求（输出一 token）把缓存续住。
      // 'idle' = 空闲时也预热（默认 'streaming' 只在跑任务时预热）。
      // 预热本身要花钱，Pi 会先算期望收益再决定要不要发；收益不足就不发。
      // 我们注册的模型没带缓存 TTL 元数据，这一项目前不触发 —— 留着是为了将来有元数据时行为明确。
      cacheWarming: 'idle',
      ...(input.packages?.length ? { packages: input.packages } : {}),
      ...(input.npmCommand ? { npmCommand: input.npmCommand } : {}),
    },
    { projectTrusted: input.projectTrusted ?? true },
  );
  const resourceLoader = new pi.DefaultResourceLoader({
    cwd: input.cwd,
    agentDir,
    settingsManager,
    additionalSkillPaths: input.skillPaths,
    appendSystemPrompt: input.appendSystemPrompt,
    ...(input.agentsFilesOverride ? { agentsFilesOverride: input.agentsFilesOverride } : {}),
    // 规则扩展始终挂载；包扩展在有包时才加（两者不冲突，工厂是数组）。
    extensionFactories: [
      rulesExtension(
        input.dynamicSections,
        input.sessionState,
        compressionSummaryBudget(model.contextWindow),
      ),
      // 上下文瘦身：旧的可重新获得的工具结果换成占位（厂商无关，会话记录不动）。
      // 裁掉的原文进本机索引，模型能用 search_output 找回来。
      contextPruneExtension({ project: input.cwd, session: input.file ?? '' }),
      ...(input.packages?.length ? packageRuntimeExtensions(pi, agentDir) : []),
    ],
    skillsOverride: (base) => ({
      ...base,
      // 名称名单只管全局 Skill；项目与包里的按路径开关，同名的不受牵连。
      skills: base.skills
        .filter((skill) => {
          const path = resolve(skill.filePath);
          return input.globalSkillDirs.some((dir) => isInside(path, dir))
            ? !input.disabledSkills.has(skill.name)
            : !input.disabledSkillPaths?.has(path);
        })
        // 装之前先扫：第三方 Skill 被拦下的不加载；内置的不扫。
        .filter((skill) => !skillBlocked(resolve(skill.filePath), input.trustedSkillPaths))
        // 描述进提示词、正文按需 read（渐进披露）。但 Pi 不截断描述，全量拼进去
        // 就能吃掉大半提示词（实测 18 个 skill 描述共 6.8KB，占 system 消息 47%）。
        // 这里截到 SKILL_DESCRIPTION_LIMIT：模型靠描述判断「该不该用这个 skill」，
        // 截断后仍能匹配上；正文仍可 read 全文。
        .map((skill) => ({
          ...skill,
          description: clampSkillDescription(skill.description),
        })),
    }),
    promptsOverride: (base) => ({
      ...base,
      prompts: base.prompts.filter((prompt) => !input.disabledPrompts?.has(prompt.name)),
    }),
  });
  await resourceLoader.reload();
  const sessionManager = input.file
    ? pi.SessionManager.open(input.file, piSessionsDir(), input.cwd)
    : pi.SessionManager.create(input.cwd, piSessionsDir());
  const { session } = await pi.createAgentSession({
    cwd: input.cwd,
    agentDir,
    model,
    thinkingLevel: thinking,
    modelRuntime: runtime,
    settingsManager,
    resourceLoader,
    sessionManager,
    customTools: input.customTools,
    excludeTools: input.disabledTools,
  });
  return session;
}

/** 设置页的模型检测：一次无工具的短请求，失败抛出 pi-ai 的错误文案（"<status>: …"）。 */
export async function verifyModel(input: {
  baseUrl: string;
  apiKey: string;
  model: string;
  reasoning: boolean;
}): Promise<string> {
  const { completeSimple } = await import('@earendil-works/pi-ai/compat');
  const model: Model<'openai-completions'> = {
    id: input.model,
    name: input.model,
    api: 'openai-completions',
    provider: 'tiAgent-verify',
    baseUrl: input.baseUrl.replace(/\/+$/, ''),
    reasoning: input.reasoning,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: LLM_DEFAULT_CONTEXT_WINDOW,
    maxTokens: 256,
  };
  const reply = await completeSimple(
    model,
    { messages: [{ role: 'user', content: 'Reply with OK.', timestamp: Date.now() }] },
    { apiKey: input.apiKey, maxTokens: 256, signal: AbortSignal.timeout(30000) },
  );
  if (reply.stopReason === 'error') throw new Error(reply.errorMessage ?? '请求失败');
  return reply.content
    .map((block) =>
      block.type === 'text' ? block.text : block.type === 'thinking' ? block.thinking : '',
    )
    .join('');
}
