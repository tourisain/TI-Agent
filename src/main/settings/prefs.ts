// workspace_settings 中的设置读写：读取时缺失或损坏的值回退默认，不向调用方抛错。
import { z } from 'zod';
import type { ThemePreference, IconPreference } from '../../shared/api';
import { fontSizeDefault, fontSizeMax, fontSizeMin, zoomLevels } from '../../shared/api';
import {
  isAccelerator,
  isShortcutActionId,
  type KeybindingOverrides,
} from '../../shared/keybindings';
import {
  CONTEXT_BUDGET_TIERS,
  type ContextBudgetTier,
  type ContextCompactionPrefs,
  type ExperimentKey,
  type ExperimentState,
  type FontId,
  type Locale,
  type TaskNotificationPrefs,
} from '../../shared/settings';
import { CODE_FONTS, DEFAULT_CODE_FONT, DEFAULT_UI_FONT, UI_FONTS } from '../../shared/fonts';
import { getDatabase } from '../database';
import type { SandboxTier } from '../../shared/permissions';
import type { RoutingPolicy } from '../../shared/llm';
import { isLoopbackUrl } from '../../shared/llm';
import { loadDecisionApiKey, saveDecisionApiKey } from '../credentials';
import type { VoicePolishMode, VoicePolishSettings } from '../../shared/voice';

export const themeSchema = z.enum(['system', 'light', 'dark']);
export const localeSchema = z.enum(['zh-CN', 'en']);
const uiFontSchema = z
  .string()
  .refine((id) => UI_FONTS.some((font) => font.id === id), '不认识的界面字体');
const codeFontSchema = z
  .string()
  .refine((id) => CODE_FONTS.some((font) => font.id === id), '不认识的代码字体');
const fontsSchema = z.object({ ui: uiFontSchema, code: codeFontSchema });
export const iconSchema = z.enum(['white', 'black']);
export const zoomSchema = z
  .number()
  .refine((value) => (zoomLevels as readonly number[]).includes(value));
export const openAtLoginSchema = z
  .string()
  .transform((value) => value === '1')
  .catch(false);

export function readSetting(key: string): string | undefined {
  const row = getDatabase().prepare('SELECT value FROM workspace_settings WHERE key=?').get(key) as
    { value: string } | undefined;
  return row?.value;
}

export function writeSetting(key: string, value: string): void {
  getDatabase().prepare('INSERT OR REPLACE INTO workspace_settings VALUES (?, ?)').run(key, value);
}

export function removeSetting(key: string): void {
  getDatabase().prepare('DELETE FROM workspace_settings WHERE key=?').run(key);
}

// 试验功能：总开关 + 子项。键缺失或值损坏时按下面的默认值走，只有显式写入 '0' 才关闭。
// 子项只在总开关开启时生效，调用方用 experimentEnabled 取「实际是否可用」。
const experimentKeys: Record<ExperimentKey, string> = {
  master: 'experimental-features',
  'usage-cost': 'experimental-usage-cost',
  'context-strategy': 'experimental-context-strategy',
  checkpoint: 'experimental-checkpoint',
  'git-sidebar': 'experimental-git-sidebar',
  verifier: 'experimental-verifier',
};

// 默认态：上下文策略与执行-验证-迭代默认开启（这两项已经过验证、收益明确），
// 总开关也随之默认开，否则它们照样不可用；其余子项仍要用户自己开。
const experimentDefaults: Record<ExperimentKey, boolean> = {
  master: true,
  'usage-cost': false,
  'context-strategy': true,
  checkpoint: false,
  'git-sidebar': false,
  verifier: true,
};

/**
 * 读一个试验功能的开关：只认显式写入的 '0'/'1'（缺键与写坏的值都按默认值走）。
 *
 * 没登记进 experimentDefaults 的键一律算关闭：新加子项时忘了登记，也是先关着而不是白送。
 */
function experimentOn(key: ExperimentKey): boolean {
  if (!(key in experimentDefaults)) return false;
  const stored = readSetting(experimentKeys[key]);
  if (stored === '0') return false;
  if (stored === '1') return true;
  return experimentDefaults[key];
}

export function savedExperiments(): ExperimentState {
  return {
    master: experimentOn('master'),
    'usage-cost': experimentOn('usage-cost'),
    'context-strategy': experimentOn('context-strategy'),
    checkpoint: experimentOn('checkpoint'),
    'git-sidebar': experimentOn('git-sidebar'),
    verifier: experimentOn('verifier'),
  };
}

export function setExperiment(key: ExperimentKey, enabled: boolean): ExperimentState {
  writeSetting(experimentKeys[key], enabled ? '1' : '0');
  return savedExperiments();
}

/**
 * 试验功能是否可用：总开关关着时子项一律不可用（子项自己开着也不算数）。
 *
 * 主进程只认这一个入口：子项别再各自判断总开关，否则总开关就成了摆设。
 */
export function experimentEnabled(key: ExperimentKey): boolean {
  if (key === 'master') return experimentOn('master');
  return experimentOn('master') && experimentOn(key);
}

export function savedTheme(): ThemePreference {
  return themeSchema.catch('system').parse(readSetting('theme'));
}

/** 界面语言：认不到就中文（英文包的缺项在渲染层落回中文原文）。 */
export function savedLocale(): Locale {
  return localeSchema.catch('zh-CN').parse(readSetting('locale'));
}

export function setLocale(input: unknown): Locale {
  const locale = localeSchema.parse(input);
  writeSetting('locale', locale);
  return locale;
}

/** 界面字体与代码字体：认不到的 id 落回默认档。 */
export function savedFonts(): { ui: FontId; code: FontId } {
  return {
    ui: readSetting('ui-font') ?? DEFAULT_UI_FONT,
    code: readSetting('code-font') ?? DEFAULT_CODE_FONT,
  };
}

export function setFonts(input: unknown): { ui: FontId; code: FontId } {
  const fonts = fontsSchema.parse(input);
  writeSetting('ui-font', fonts.ui);
  writeSetting('code-font', fonts.code);
  return fonts;
}

export function savedIcon(): IconPreference {
  return iconSchema.catch('white').parse(readSetting('icon'));
}

export function savedZoom(): number {
  return zoomSchema.catch(1).parse(Number(readSetting('zoom')));
}

/** 字号（px）：取整并夹到 12–20；非数字（含 NaN、字符串垃圾）回落默认。 */
export function normalizeFontSize(value: unknown): number {
  const size = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(size)) return fontSizeDefault;
  return Math.min(fontSizeMax, Math.max(fontSizeMin, Math.round(size)));
}

export function savedFontSize(): number {
  return normalizeFontSize(readSetting('font-size') ?? fontSizeDefault);
}

export function savedOpenAtLogin(): boolean {
  return openAtLoginSchema.parse(readSetting('open-at-login'));
}

// ---------------------------------------------------------------------------
// 桌面通知提醒（键由 notifications/system.ts 的弹出守卫读取；默认开启维持既有行为）。
// ---------------------------------------------------------------------------

export const desktopNotificationsSchema = z
  .string()
  .transform((value) => value === '1')
  .catch(true);

/** 设置键；与 notifications/system.ts 的弹出守卫共用同一份。 */
export const DESKTOP_NOTIFICATIONS_KEY = 'desktop-notifications';
// 改名前的键：读一次就迁走，用户已有的取舍不丢，旧键也不留在库里。
const LEGACY_DESKTOP_NOTIFICATIONS_KEY = 'campus-notifications';

export function savedDesktopNotifications(): boolean {
  const current = readSetting(DESKTOP_NOTIFICATIONS_KEY);
  if (current !== undefined) return desktopNotificationsSchema.parse(current);
  const legacy = readSetting(LEGACY_DESKTOP_NOTIFICATIONS_KEY);
  if (legacy === undefined) return desktopNotificationsSchema.parse(current);
  writeSetting(DESKTOP_NOTIFICATIONS_KEY, legacy);
  removeSetting(LEGACY_DESKTOP_NOTIFICATIONS_KEY);
  return desktopNotificationsSchema.parse(legacy);
}

/** 语音转写用的模型名：走服务商的转写接口时用（OpenAI 兼容的默认是 whisper-1）。 */
export function savedVoiceModel(): string {
  return readSetting('voice-model') || 'whisper-1';
}

export function setVoiceModel(model: string): string {
  const value = model.trim() || 'whisper-1';
  writeSetting('voice-model', value);
  return value;
}

/**
 * 归一化一个服务地址：必须是 http(s)，去掉结尾的斜杠；空串＝不设。
 *
 * 地址只有两种形状（根地址、带 /vN 的 API 根），写错就是连不上 —— 与其各写一套校验，
 * 不如在这里统一判掉，顺带把「填的是什么」说清楚。
 */
function normalizeServiceUrl(url: unknown, label: string): string {
  const value = String(url ?? '').trim();
  if (!value) return '';
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${label}不是有效的 URL`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
    throw new Error(`${label}只支持 http 或 https`);
  return parsed.toString().replace(/\/+$/, '');
}

/**
 * 转写服务地址：留空＝用当前模型服务转写；填了就只用它。
 *
 * 单独设一个地址是为了接本机的 ASR（whisper.cpp 之类）：音频不出本机，
 * 也不跟着聊天用的那家服务商走。
 */
export function savedVoiceEndpoint(): string {
  return readSetting('voice-endpoint') ?? '';
}

export function setVoiceEndpoint(url: unknown): string {
  const normalized = normalizeServiceUrl(url, '转写服务地址');
  if (!normalized) {
    removeSetting('voice-endpoint');
    return '';
  }
  writeSetting('voice-endpoint', normalized);
  return normalized;
}

/**
 * 语义召回服务地址：留空＝不做语义检索（符号倒排索引照旧）。
 *
 * 填了就用用户自带的推理服务（llama-server 之类）的 embedding 端点，
 * 让「意思相近」的查询也能定位到文件 —— 符号名对不上时的那一半检索由它补。
 */
export function savedSemanticEndpoint(): string {
  return readSetting('semantic-endpoint') ?? '';
}

export function setSemanticEndpoint(url: unknown): string {
  const normalized = normalizeServiceUrl(url, '语义召回服务地址');
  if (!normalized) {
    removeSetting('semantic-endpoint');
    return '';
  }
  writeSetting('semantic-endpoint', normalized);
  return normalized;
}

/**
 * 判断模型（决策点用）：服务地址与模型 id。留空＝不做判断，走原来的行为。
 *
 * 地址可以填官方的云端判断服务（Jev 这类，或任何 OpenAI 兼容的官方模型），
 * 也可以填本机端点。公网地址必须 https —— 判断要把会话状态发过去，密钥不该走明文。
 */
export function savedDecisionEndpoint(): string {
  return readSetting('decision-endpoint') ?? '';
}

export function setDecisionEndpoint(url: unknown): string {
  const normalized = normalizeServiceUrl(url, '判断模型服务地址');
  if (!normalized) {
    removeSetting('decision-endpoint');
    return '';
  }
  if (!isLoopbackUrl(normalized) && new URL(normalized).protocol !== 'https:')
    throw new Error('判断模型服务地址填公网地址时必须用 https');
  writeSetting('decision-endpoint', normalized);
  return normalized;
}

/** 判断模型的 API Key：加密存本机文件（不进 SQLite，也不回渲染层）。 */
export function savedDecisionApiKey(): string {
  try {
    return loadDecisionApiKey();
  } catch {
    return '';
  }
}

export function setDecisionApiKey(apiKey: unknown): boolean {
  const value = typeof apiKey === 'string' ? apiKey.trim() : '';
  saveDecisionApiKey(value);
  return Boolean(value);
}

export function savedDecisionModelId(): string {
  return readSetting('decision-model-id') ?? '';
}

/**
 * 判断点的总开关：配好了也只是「可用」，开不开由用户说了算。
 *
 * 默认开 —— 没配过地址与模型时本来就不判断，开关对那些人没有意义；
 * 配过的人如果被判断拖慢或不想把状态发出去，这一个开关就能全关。
 */
export function decisionEnabled(): boolean {
  return readSetting('decision-enabled') !== 'off';
}

export function setDecisionEnabled(enabled: unknown): boolean {
  const on = enabled !== false;
  if (on) removeSetting('decision-enabled');
  else writeSetting('decision-enabled', 'off');
  return on;
}

export function setDecisionModelId(model: unknown): string {
  const value = typeof model === 'string' ? model.trim() : '';
  if (!value) {
    removeSetting('decision-model-id');
    return '';
  }
  writeSetting('decision-model-id', value);
  return value;
}

/** 对外提供本机 MCP 服务：默认关 —— 这个开关打开后别的 Agent 就能在本机调用 TI Agent。 */
export function savedMcpServerEnabled(): boolean {
  return readSetting('mcp-server-enabled') === '1';
}

export function setMcpServerEnabled(enabled: boolean): boolean {
  writeSetting('mcp-server-enabled', enabled ? '1' : '0');
  return enabled;
}

/**
 * 离线模式：默认关。打开后 Agent 不再与公网上的服务通信。
 *
 * 关掉的是「Agent 替用户往外送东西」这条路（云端模型、搜索、抓页、内置浏览器的自动操作），
 * 用户自己手动开网页不受影响 —— 那是用户的行为，不是 Agent 在传数据。
 */
export function savedOfflineMode(): boolean {
  // 库还没开时按「不离线」走：读设置失败不该把整轮对话带崩（与上下文预算档位同一个路子）。
  try {
    return readSetting('offline-mode') === '1';
  } catch {
    return false;
  }
}

export function setOfflineMode(enabled: boolean): boolean {
  writeSetting('offline-mode', enabled ? '1' : '0');
  return enabled;
}

/**
 * 语音润色设置：模式（转写后要不要让模型把口语整理成文字）、自定义风格、词典热词。
 *
 * 三个字段一起读一起写 —— 界面总是要一起显示，分成三套接口只是多写三倍样板。
 */
export const voicePolishModeSchema = z.enum([
  'off',
  'light',
  'prompt',
  'formal',
] satisfies readonly VoicePolishMode[]);

export function savedVoicePolish(): VoicePolishSettings {
  return {
    mode: voicePolishModeSchema.catch('off').parse(readSetting('voice-polish-mode')),
    style: readSetting('voice-polish-style') ?? '',
    dictionary: readSetting('voice-polish-dictionary') ?? '',
  };
}

export function setVoicePolish(value: unknown): VoicePolishSettings {
  const input = (value ?? {}) as Partial<VoicePolishSettings>;
  writeSetting('voice-polish-mode', voicePolishModeSchema.parse(input.mode ?? 'off'));
  writeSetting('voice-polish-style', String(input.style ?? ''));
  writeSetting('voice-polish-dictionary', String(input.dictionary ?? ''));
  return savedVoicePolish();
}

/** 润色模式：转写后要不要让模型整理一遍，以及整理成什么样。 */
export function savedVoicePolishMode(): VoicePolishMode {
  return voicePolishModeSchema.catch('off').parse(readSetting('voice-polish-mode'));
}

/** 自定义风格提示词：追加在模式指令之后。 */
export function savedVoiceStyle(): string {
  return readSetting('voice-polish-style') ?? '';
}

/** 词典热词：一行一个专有名词。 */
export function savedVoiceDictionary(): string {
  return readSetting('voice-polish-dictionary') ?? '';
}
/** 看屏结果窗：模型看到的那张图与它说的话，弹一个置顶小窗给人看。默认开。 */
export function savedWatchPeek(): boolean {
  return readSetting('watch-peek') !== '0';
}

export function setWatchPeek(enabled: boolean): boolean {
  writeSetting('watch-peek', enabled ? '1' : '0');
  return enabled;
}

/** 看屏时朗读模型的回复：会出声，默认关。 */
export function savedWatchVoice(): boolean {
  return readSetting('watch-voice') === '1';
}

export function setWatchVoice(enabled: boolean): boolean {
  writeSetting('watch-voice', enabled ? '1' : '0');
  return enabled;
}
export function setDesktopNotifications(enabled: boolean): boolean {
  writeSetting(DESKTOP_NOTIFICATIONS_KEY, enabled ? '1' : '0');
  return enabled;
}

// ---------------------------------------------------------------------------
// Agent 任务通知偏好（Run completed/failed 的系统提醒）。
// ---------------------------------------------------------------------------

const taskNotificationsDefaults: TaskNotificationPrefs = { completed: false, failed: true };

export const taskNotificationsSchema = z.object({
  completed: z.boolean(),
  failed: z.boolean(),
});

/** 键缺失或 JSON 损坏回退默认（failed 开、completed 关）。 */
export function getTaskNotificationPrefs(): TaskNotificationPrefs {
  const raw = readSetting('task-notifications');
  if (raw === undefined) return { ...taskNotificationsDefaults };
  try {
    return taskNotificationsSchema.catch({ ...taskNotificationsDefaults }).parse(JSON.parse(raw));
  } catch {
    return { ...taskNotificationsDefaults };
  }
}

export function setTaskNotificationPrefs(input: unknown): TaskNotificationPrefs {
  const prefs = taskNotificationsSchema.parse(input);
  writeSetting('task-notifications', JSON.stringify(prefs));
  return prefs;
}

// ---------------------------------------------------------------------------
// 上下文策略（试验功能）：自动压缩的余量与保留量。
// ---------------------------------------------------------------------------

/** 与内核的默认值一致（DEFAULT_COMPACTION_SETTINGS）：用户没改过就按内核的来。 */
const contextCompactionDefaults: ContextCompactionPrefs = {
  reserveTokens: 16384,
  keepRecentTokens: 20000,
};

export const contextCompactionSchema = z.object({
  reserveTokens: z.number().int().min(0).max(1_000_000),
  keepRecentTokens: z.number().int().min(0).max(1_000_000),
});

export function getContextCompaction(): ContextCompactionPrefs {
  const raw = readSetting('context-compaction');
  if (raw === undefined) return { ...contextCompactionDefaults };
  try {
    return contextCompactionSchema.catch({ ...contextCompactionDefaults }).parse(JSON.parse(raw));
  } catch {
    return { ...contextCompactionDefaults };
  }
}

export function setContextCompaction(input: unknown): ContextCompactionPrefs {
  const prefs = contextCompactionSchema.parse(input);
  writeSetting('context-compaction', JSON.stringify(prefs));
  return prefs;
}

// ---------------------------------------------------------------------------
// 上下文预算：会话允许积累多少历史，也是单次请求工作集的上限
// ---------------------------------------------------------------------------

const contextBudgetSchema = z.enum(
  CONTEXT_BUDGET_TIERS.map((tier) => tier.id) as [ContextBudgetTier, ...ContextBudgetTier[]],
);

/** 档位：默认 256K。 */
export function getContextBudget(): ContextBudgetTier {
  try {
    const raw = readSetting('context-budget');
    return contextBudgetSchema.catch('256k').parse(raw ?? '256k');
  } catch {
    // 库还没开时不该把整轮对话带崩：按默认档走。
    return '256k';
  }
}

export function setContextBudget(input: unknown): ContextBudgetTier {
  const tier = contextBudgetSchema.parse(input);
  writeSetting('context-budget', tier);
  return tier;
}

/**
 * 建会话时用的上下文策略：试验功能没开就没有；读不到（数据库还没打开）也当没有 ——
 * 那会儿不能因为读设置失败把整轮对话带崩。
 */
export function contextCompactionSettings(): ContextCompactionPrefs | undefined {
  try {
    return experimentEnabled('context-strategy') ? getContextCompaction() : undefined;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// 工作现场偏好（启动恢复上次项目与标签）。
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 快捷键覆盖项（只存用户改过的动作；默认键位留在 shared/keybindings.ts，
// 后续调整默认值仍能到达既有用户）。
// ---------------------------------------------------------------------------

const keybindingOverridesDefaults: KeybindingOverrides = {};

// 键须是目录内的动作 id（未知 id 报错而不是静默丢弃）；值要么是 null（显式解绑），
// 要么是合法键位串。与默认值相同的覆盖项照原样保存，不裁剪（见下）。
export const keybindingOverridesSchema = z.record(
  z.string().refine(isShortcutActionId),
  z.union([z.null(), z.string().refine(isAccelerator)]),
);

/** 键缺失或 JSON 损坏回退空覆盖；未知动作 id / 非法键位串逐条丢弃，合法兄弟项保留。 */
export function getKeybindingOverrides(): KeybindingOverrides {
  const raw = readSetting('keybindings');
  if (raw === undefined) return { ...keybindingOverridesDefaults };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...keybindingOverridesDefaults };
  }
  // 'null'、数组、标量都能通过 JSON.parse，但不是覆盖项对象；逐条过滤前先挡住。
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ...keybindingOverridesDefaults };
  }
  const overrides: KeybindingOverrides = {};
  for (const [id, value] of Object.entries(parsed)) {
    if (!isShortcutActionId(id)) continue;
    if (value === null || isAccelerator(value)) overrides[id] = value;
  }
  return overrides;
}

/**
 * 部分合并：只写传入的动作，未传动作保持现值。
 * 不做“与默认值相同就不存”的裁剪——那会让写入结果依赖当前默认表，
 * 默认值一改旧覆盖项的语义就变了；多存一条冗余项换来可预测的读写。
 */
export function setKeybindingOverrides(input: unknown): KeybindingOverrides {
  const patch = keybindingOverridesSchema.parse(input);
  const next = { ...getKeybindingOverrides(), ...patch };
  writeSetting('keybindings', JSON.stringify(next));
  return next;
}

/** 清空全部覆盖：写空对象而不是删键，读取路径只有一种形态。 */
export function resetKeybindingOverrides(): KeybindingOverrides {
  writeSetting('keybindings', JSON.stringify(keybindingOverridesDefaults));
  return { ...keybindingOverridesDefaults };
}

// ---------------------------------------------------------------------------
// 用户附加 Instruction（设置 › 自定义指令）：随系统提示注入每次 Run，缺省为空
// （空串 = 不注入）。上限与自定义指令正文一致，避免一条偏好挤占过多上下文预算。
// ---------------------------------------------------------------------------

export const instructionSchema = z.string().trim().max(2000);

/** 键缺失、超长或数据损坏一律回退空串：注入端只关心“有没有内容”。 */
export function getAgentInstruction(): string {
  return instructionSchema.catch('').parse(readSetting('agent-instruction') ?? '');
}

export function setAgentInstruction(input: unknown): string {
  const text = instructionSchema.parse(input);
  writeSetting('agent-instruction', text);
  return text;
}

// ---------------------------------------------------------------------------
// 更新已下载、但用户选了「下次启动时提醒」的标记。主进程在启动后尽早准备更新，
// 读到就清掉：只尝试一次，失败不无限重试（否则每次启动都会静默试一遍）。
// ---------------------------------------------------------------------------

/** 键缺失或值损坏都视为没有待装：只认显式写入的 '1'。 */
export function savedPendingInstall(): boolean {
  return readSetting('pending-install') === '1';
}

export function setPendingInstall(pending: boolean): boolean {
  writeSetting('pending-install', pending ? '1' : '0');
  return pending;
}

// ---------------------------------------------------------------------------
// 「上次发起安装的目标版本」：quitAndInstall 是异步拉起安装器、随后进程就退出，
// 安装器被 SmartScreen / UAC / 权限提示拦下时内存里的状态全没了 —— 只有落盘能留下痕迹。
// ---------------------------------------------------------------------------

export function setUpdateInstalling(version: string): void {
  writeSetting('update-installing', version);
}

/** 记下但还没确认装上的目标版本；空串表示没有。 */
export function updateInstalling(): string {
  return readSetting('update-installing') ?? '';
}

// ---------------------------------------------------------------------------
// 执行权限分级（设置 › 通用 › 执行权限）：命令与文件读写的管控档位。
// ---------------------------------------------------------------------------

export const sandboxTierSchema = z.enum([
  'read-only',
  'workspace',
  'full',
  'unrestricted',
] satisfies readonly SandboxTier[]);

/** 键缺失或数据损坏都回退默认档（工作区）。 */
export function savedSandboxTier(): SandboxTier {
  return sandboxTierSchema.catch('workspace').parse(readSetting('sandbox-tier'));
}

export function setSandboxTier(tier: unknown): SandboxTier {
  const value = sandboxTierSchema.parse(tier);
  writeSetting('sandbox-tier', value);
  return value;
}

// ---------------------------------------------------------------------------
// 路由策略（设置 › 模型供应商）：会话没显式选模型时按什么顺序挑模型服务。
// ---------------------------------------------------------------------------

export const routingPolicySchema = z.enum([
  'manual',
  'local-first',
  'cloud-first',
] satisfies readonly RoutingPolicy[]);

/** 键缺失或数据损坏都回退默认策略（手动，不自动换服务）。 */
export function savedRoutingPolicy(): RoutingPolicy {
  return routingPolicySchema.catch('manual').parse(readSetting('routing-policy'));
}

export function setRoutingPolicy(policy: unknown): RoutingPolicy {
  const value = routingPolicySchema.parse(policy);
  writeSetting('routing-policy', value);
  return value;
}

// ---------------------------------------------------------------------------
// 内核沙箱档位：低完整性（写隔离）或 AppContainer（再加读隔离）。
// ---------------------------------------------------------------------------

export const kernelTierSchema = z.enum(['job-limits', 'appcontainer']);

/** 键缺失或数据损坏都回退默认档（低完整性）。 */
export function savedKernelTier(): 'job-limits' | 'appcontainer' {
  return kernelTierSchema.catch('job-limits').parse(readSetting('sandbox-kernel'));
}

export function setKernelTier(tier: unknown): 'job-limits' | 'appcontainer' {
  const value = kernelTierSchema.parse(tier);
  writeSetting('sandbox-kernel', value);
  return value;
}
