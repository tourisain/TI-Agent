import type {
  ContextBudgetTier,
  FontFamilyFiles,
  FontId,
  Locale,
  ContextCompactionPrefs,
  ExperimentKey,
  IconPreference,
  KeybindingOverrides,
  KernelTier,
  McpServerStatus,
  RoutingPolicy,
  SettingsApi,
  SandboxTier,
  TaskNotificationPrefs,
  ThemePreference,
  VoicePolishSettings,
  ZoomPreference,
} from '../shared/api';
import { invoke } from './lib';

export const settings = {
  getExperiments: () => invoke('settings:get-experiments'),
  getAuditKeepAll: () => invoke('settings:get-audit-keep-all') as Promise<boolean>,
  setAuditKeepAll: (enabled: boolean) =>
    invoke('settings:set-audit-keep-all', enabled) as Promise<boolean>,
  getDecisionModel: () =>
    invoke('settings:get-decision-model') as Promise<{
      endpoint: string;
      model: string;
      hasKey: boolean;
      enabled: boolean;
    }>,
  setDecisionModel: (value: {
    endpoint?: string;
    model?: string;
    apiKey?: string;
    enabled?: boolean;
  }) =>
    invoke('settings:set-decision-model', value) as Promise<{
      endpoint: string;
      model: string;
      hasKey: boolean;
      enabled: boolean;
    }>,
  setExperiment: (key: ExperimentKey, enabled: boolean) =>
    invoke('settings:set-experiment', key, enabled),
  getPricing: () => invoke('settings:get-pricing'),
  setPricing: (text: string) => invoke('settings:set-pricing', text),
  getContextCompaction: () =>
    invoke('settings:get-context-compaction') as Promise<ContextCompactionPrefs>,
  setContextCompaction: (prefs: ContextCompactionPrefs) =>
    invoke('settings:set-context-compaction', prefs) as Promise<ContextCompactionPrefs>,
  getContextBudget: () => invoke('settings:get-context-budget') as Promise<ContextBudgetTier>,
  setContextBudget: (tier: ContextBudgetTier) =>
    invoke('settings:set-context-budget', tier) as Promise<ContextBudgetTier>,
  getLocale: () => invoke('settings:get-locale') as Promise<Locale>,
  setLocale: (locale: Locale) => invoke('settings:set-locale', locale) as Promise<Locale>,
  getFonts: () => invoke('settings:get-fonts') as Promise<{ ui: FontId; code: FontId }>,
  setFonts: (fonts: { ui: FontId; code: FontId }) =>
    invoke('settings:set-fonts', fonts) as Promise<{ ui: FontId; code: FontId }>,
  getDownloadedFonts: () => invoke('settings:list-font-files') as Promise<FontFamilyFiles[]>,
  installFont: (kind: 'ui' | 'code', id: string) =>
    invoke('settings:install-font', kind, id) as Promise<FontFamilyFiles>,
  getTheme: () => invoke('settings:get-theme'),
  setTheme: (theme: ThemePreference) => invoke('settings:set-theme', theme),
  getIcon: () => invoke('settings:get-icon'),
  setIcon: (icon: IconPreference) => invoke('settings:set-icon', icon),
  getZoom: () => invoke('settings:get-zoom'),
  setZoom: (zoom: ZoomPreference) => invoke('settings:set-zoom', zoom),
  getFontSize: () => invoke('settings:get-font-size'),
  setFontSize: (size: number) => invoke('settings:set-font-size', size),
  getKeepAwake: () => invoke('settings:get-keep-awake'),
  setKeepAwake: (enabled: boolean) => invoke('settings:set-keep-awake', enabled),
  getOpenAtLogin: () => invoke('settings:get-open-at-login'),
  setOpenAtLogin: (enabled: boolean) => invoke('settings:set-open-at-login', enabled),
  getDesktopNotifications: () => invoke('settings:get-desktop-notifications'),
  setDesktopNotifications: (enabled: boolean) =>
    invoke('settings:set-desktop-notifications', enabled),
  getWatchPeek: () => invoke('settings:get-watch-peek') as Promise<boolean>,
  setWatchPeek: (enabled: boolean) =>
    invoke('settings:set-watch-peek', enabled) as Promise<boolean>,
  getWatchVoice: () => invoke('settings:get-watch-voice') as Promise<boolean>,
  setWatchVoice: (enabled: boolean) =>
    invoke('settings:set-watch-voice', enabled) as Promise<boolean>,
  getVoiceModel: () => invoke('settings:get-voice-model') as Promise<string>,
  setVoiceModel: (model: string) => invoke('settings:set-voice-model', model) as Promise<string>,
  getVoiceEndpoint: () => invoke('settings:get-voice-endpoint') as Promise<string>,
  setVoiceEndpoint: (url: string) => invoke('settings:set-voice-endpoint', url) as Promise<string>,
  getSemanticEndpoint: () => invoke('settings:get-semantic-endpoint') as Promise<string>,
  setSemanticEndpoint: (url: string) =>
    invoke('settings:set-semantic-endpoint', url) as Promise<string>,
  getMcpServer: () => invoke('settings:get-mcp-server') as Promise<McpServerStatus>,
  setMcpServer: (enabled: boolean) =>
    invoke('settings:set-mcp-server', enabled) as Promise<McpServerStatus>,
  getOfflineMode: () => invoke('settings:get-offline-mode') as Promise<boolean>,
  setOfflineMode: (enabled: boolean) =>
    invoke('settings:set-offline-mode', enabled) as Promise<boolean>,
  getVoicePolish: () => invoke('settings:get-voice-polish') as Promise<VoicePolishSettings>,
  setVoicePolish: (prefs: VoicePolishSettings) =>
    invoke('settings:set-voice-polish', prefs) as Promise<VoicePolishSettings>,
  getTaskNotifications: () => invoke('settings:get-task-notifications'),
  setTaskNotifications: (prefs: TaskNotificationPrefs) =>
    invoke('settings:set-task-notifications', prefs),
  getKeybindings: () => invoke('settings:get-keybindings'),
  setKeybindings: (patch: KeybindingOverrides) => invoke('settings:set-keybindings', patch),
  resetKeybindings: () => invoke('settings:reset-keybindings'),
  getInstruction: () => invoke('settings:get-instruction'),
  setInstruction: (text: string) => invoke('settings:set-instruction', text),
  getSandboxTier: () => invoke('settings:get-sandbox-tier'),
  setSandboxTier: (tier: SandboxTier) => invoke('settings:set-sandbox-tier', tier),
  getRoutingPolicy: () => invoke('settings:get-routing-policy') as Promise<RoutingPolicy>,
  setRoutingPolicy: (policy: RoutingPolicy) =>
    invoke('settings:set-routing-policy', policy) as Promise<RoutingPolicy>,
  getKernelTier: () => invoke('settings:get-kernel-tier'),
  setKernelTier: (tier: KernelTier) => invoke('settings:set-kernel-tier', tier),
  listAudit: (limit?: number) => invoke('settings:list-audit', limit),
  rollbackAudit: (id: string) => invoke('settings:rollback-audit', id),
  getKernelSandbox: () => invoke('settings:get-kernel-sandbox'),
} satisfies SettingsApi;
