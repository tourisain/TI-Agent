import type { KeybindingOverrides } from './keybindings';
import type { FontFamilyFiles } from './fonts';
import type { AuditEvent, KernelSandboxView, KernelTier, SandboxTier } from './permissions';
import type { RoutingPolicy } from './llm';
import type { VoicePolishSettings } from './voice';

export type ThemePreference = 'system' | 'light' | 'dark';

/** 界面语言。中文是默认；英文包没收录的文案落回中文。 */
export type Locale = 'zh-CN' | 'en';

/** 界面字体与代码字体的档位 id（见 shared/fonts.ts 的清单）。 */
export type FontId = string;

/** 应用图标底色：white 对应 TI_Agent_white_bg.png，black 对应 TI_Agent_black_bg.png。 */
export type IconPreference = 'white' | 'black';

/** 页面缩放档位（webContents zoom factor）：百分比阶梯与系统显示缩放一致。 */
export const zoomLevels = [0.9, 1, 1.1, 1.25, 1.5] as const;
export type ZoomPreference = (typeof zoomLevels)[number];

/** 全局字号（px）：直接作为根元素 font-size，rem 派生的文字、间距与图标一起缩放。 */
export const fontSizeMin = 12;
export const fontSizeMax = 20;
export const fontSizeDefault = 16;

/** Agent 任务（Run 终态）的系统提醒偏好；failed 默认开、completed 默认关（低干扰）。 */
export interface TaskNotificationPrefs {
  completed: boolean;
  failed: boolean;
}

/**
 * 试验功能：总开关 + 子项。子项只在总开关开启时生效。
 *
 * usage-cost = 用量与成本（价格表、花费、检索与缺页统计）；
 * context-strategy = 上下文策略（压缩按钮、压缩前刷新索引、自动压缩阈值、上下文预算）；
 * checkpoint = 自动 git 检查点；
 * git-sidebar = 侧边栏显示 Git 分支与改动数（默认关闭）；
 * verifier = 执行-验证-迭代回路（改完代码自动跑一遍验证，失败就交回模型改）。
 */
export const EXPERIMENT_KEYS = [
  'master',
  'usage-cost',
  'context-strategy',
  'checkpoint',
  'git-sidebar',
  'verifier',
] as const;
export type ExperimentKey = (typeof EXPERIMENT_KEYS)[number];
export type ExperimentState = Record<ExperimentKey, boolean>;

/**
 * 上下文预算档位：这一轮能带多少历史（单次请求的工作集上限）。
 *
 * 默认 256K，最高 512K。再大没有意义 —— Anthropic 的 1M 是模型默认且要服务商单独开，
 * 没有哪家的公开端点稳定支持更大窗口；单次请求发不出去只会换来 400。
 *
 * 超出窗口的历史不是丢了：它仍完整留在会话记录里，模型可以用 recall_history 找回来
 * （能召回多少见 context-budget.ts）。
 */
export const CONTEXT_BUDGET_TIERS = [
  { id: '256k', label: '256K', tokens: 256_000 },
  { id: '512k', label: '512K', tokens: 512_000 },
] as const;
export type ContextBudgetTier = (typeof CONTEXT_BUDGET_TIERS)[number]['id'];

/** 上下文策略（试验功能）：自动压缩的余量与保留量，单位 token。 */
export interface ContextCompactionPrefs {
  /** 给模型留多少余量才触发压缩：余量越大越早压缩。 */
  reserveTokens: number;
  /** 压缩时保留最近多少 token 原样：近期的对话不进摘要。 */
  keepRecentTokens: number;
}

/** 本机 MCP 服务的状态：对外把 TI Agent 的能力交给别的 Agent 调。 */
export interface McpServerStatus {
  enabled: boolean;
  /** 服务地址（开着才有）。 */
  url: string;
  /** stdio 桥接脚本的路径（开着才有）。 */
  bridgePath: string;
  /** 给 MCP 客户端的现成配置。 */
  clientConfig: string;
}

export interface SettingsApi {
  getExperiments(): Promise<ExperimentState>;
  /** 执行审计是否保留全部记录（默认按天保留最近 7 天）。 */
  getAuditKeepAll(): Promise<boolean>;
  setAuditKeepAll(enabled: boolean): Promise<boolean>;
  setExperiment(key: ExperimentKey, enabled: boolean): Promise<ExperimentState>;
  /** 上下文策略：自动压缩的余量与保留量。 */
  getContextCompaction(): Promise<ContextCompactionPrefs>;
  setContextCompaction(prefs: ContextCompactionPrefs): Promise<ContextCompactionPrefs>;
  /** 上下文预算档位：这一轮能带多少历史（单次请求的工作集上限）。 */
  getContextBudget(): Promise<ContextBudgetTier>;
  setContextBudget(tier: ContextBudgetTier): Promise<ContextBudgetTier>;
  /** 界面语言。 */
  getLocale(): Promise<Locale>;
  setLocale(locale: Locale): Promise<Locale>;
  /** 界面字体与代码字体档位。 */
  getFonts(): Promise<{ ui: FontId; code: FontId }>;
  setFonts(fonts: { ui: FontId; code: FontId }): Promise<{ ui: FontId; code: FontId }>;
  /** 已下载的字体清单（主进程管的目录）。 */
  getDownloadedFonts(): Promise<FontFamilyFiles[]>;
  /** 下载一个字体家族；下载源由主进程的表里查。 */
  installFont(kind: 'ui' | 'code', id: string): Promise<FontFamilyFiles>;
  /** 模型价格表文本（每行「模型id 输入 输出 缓存读」，单位元/百万 token）。 */
  getPricing(): Promise<string>;
  setPricing(text: string): Promise<string>;
  getTheme(): Promise<ThemePreference>;
  setTheme(theme: ThemePreference): Promise<ThemePreference>;
  getIcon(): Promise<IconPreference>;
  setIcon(icon: IconPreference): Promise<IconPreference>;
  getZoom(): Promise<ZoomPreference>;
  setZoom(zoom: ZoomPreference): Promise<ZoomPreference>;
  getFontSize(): Promise<number>;
  setFontSize(size: number): Promise<number>;
  /** 开机自启状态；打包版以系统启动项为准，开发运行读本地偏好。 */
  getOpenAtLogin(): Promise<boolean>;
  setOpenAtLogin(enabled: boolean): Promise<boolean>;
  /** 防止休眠：开启后系统不因空闲挂起应用（屏幕仍可熄屏）。 */
  getKeepAwake(): Promise<boolean>;
  setKeepAwake(enabled: boolean): Promise<boolean>;
  /** 桌面通知提醒开关；关闭只停桌面弹窗，应用内通知列表不受影响。 */
  getDesktopNotifications(): Promise<boolean>;
  setDesktopNotifications(enabled: boolean): Promise<boolean>;
  /** 看屏时弹结果小窗（模型看到的那张图与它说的话）。 */
  getWatchPeek(): Promise<boolean>;
  setWatchPeek(enabled: boolean): Promise<boolean>;
  /** 看屏时朗读模型的回复（会出声）。 */
  getWatchVoice(): Promise<boolean>;
  setWatchVoice(enabled: boolean): Promise<boolean>;
  /** 语音转写用的模型名（走服务商的转写接口）。 */
  getVoiceModel(): Promise<string>;
  setVoiceModel(model: string): Promise<string>;
  /** 转写服务地址：留空＝用当前模型服务转写；填了就只用它（本机 ASR，音频不出本机）。 */
  getVoiceEndpoint(): Promise<string>;
  setVoiceEndpoint(url: string): Promise<string>;
  /** 语义召回服务地址：留空＝不做语义检索；填了就用本机推理服务的 embedding 端点。 */
  getSemanticEndpoint(): Promise<string>;
  setSemanticEndpoint(url: string): Promise<string>;
  /** 判断模型（决策点用）：服务地址、模型 id、是否已设密钥与总开关；留空＝不做判断。 */
  getDecisionModel(): Promise<{
    endpoint: string;
    model: string;
    hasKey: boolean;
    enabled: boolean;
  }>;
  setDecisionModel(value: {
    endpoint?: string;
    model?: string;
    apiKey?: string;
    enabled?: boolean;
  }): Promise<{ endpoint: string; model: string; hasKey: boolean; enabled: boolean }>;
  /** 对外提供本机 MCP 服务：开了别的 Agent 就能把本机能力当工具调。 */
  getMcpServer(): Promise<McpServerStatus>;
  setMcpServer(enabled: boolean): Promise<McpServerStatus>;
  /** 离线模式：Agent 不再与公网上的服务通信（云端模型、搜索、抓页、内置浏览器）。 */
  getOfflineMode(): Promise<boolean>;
  setOfflineMode(enabled: boolean): Promise<boolean>;
  /** 语音润色设置：模式、自定义风格、词典热词。 */
  getVoicePolish(): Promise<VoicePolishSettings>;
  setVoicePolish(prefs: VoicePolishSettings): Promise<VoicePolishSettings>;
  getTaskNotifications(): Promise<TaskNotificationPrefs>;
  setTaskNotifications(prefs: TaskNotificationPrefs): Promise<TaskNotificationPrefs>;
  /** 快捷键覆盖项（只存与默认不同的动作）；null 表示显式解绑。 */
  getKeybindings(): Promise<KeybindingOverrides>;
  setKeybindings(patch: KeybindingOverrides): Promise<KeybindingOverrides>;
  /** 清空全部覆盖，回到默认键位。 */
  resetKeybindings(): Promise<KeybindingOverrides>;
  /** Agent 的全局附加 Instruction（设置 › 自定义指令）；空串表示不注入。 */
  getInstruction(): Promise<string>;
  setInstruction(text: string): Promise<string>;
  /** 执行权限档位（命令与文件读写的管控强度）。 */
  getSandboxTier(): Promise<SandboxTier>;
  setSandboxTier(tier: SandboxTier): Promise<SandboxTier>;
  /** 路由策略：会话没显式选模型时按什么顺序挑模型服务。 */
  getRoutingPolicy(): Promise<RoutingPolicy>;
  setRoutingPolicy(policy: RoutingPolicy): Promise<RoutingPolicy>;
  /** 内核沙箱档位：低完整性（写隔离）或 AppContainer（再加读隔离）。 */
  getKernelTier(): Promise<KernelTier>;
  setKernelTier(tier: KernelTier): Promise<KernelTier>;
  /** 最近的执行审计记录（新的在前）。 */
  listAudit(limit?: number): Promise<AuditEvent[]>;
  /** 回滚一次文件改动（把审计里记的改前原文写回去）。 */
  rollbackAudit(id: string): Promise<{ ok: boolean; message: string }>;
  /** 当前平台的内核沙箱能力（能否启用内核级隔离）。 */
  getKernelSandbox(): Promise<KernelSandboxView>;
}

export type SettingsSectionId =
  | 'general'
  | 'appearance'
  | 'shortcuts'
  | 'workspace'
  | 'archived'
  | 'providers'
  | 'capabilities'
  | 'commands'
  | 'skills'
  | 'mcp'
  | 'packages'
  | 'remotes'
  | 'devices'
  | 'about'
  | 'privacy'
  | 'terms';
