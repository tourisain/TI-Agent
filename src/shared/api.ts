// 聚合出口：领域契约在同目录领域文件，本文件只 re-export，保证全仓既有 import 路径不变。
// 领域类型变化请直接改对应文件，不在此处添加逻辑。
import type { BackupApi } from './backup';
import type { CacheApi } from './cache';
import type { CapabilityApi } from './capabilities';
import type { ChatApi } from './chat';
import type { PackageApi } from './packages';
import type { ConsentApi } from './consent';
import type { LayoutApi } from './layout';
import type { LlmApi } from './llm';
import type { NotificationsApi } from './notifications';
import type { RemoteApi } from './remotes';
import type { SearchApi } from './search';
import type { SessionApi } from './session';
import type { SettingsApi } from './settings';
import type { UsageApi } from './usage';
export type {
  AgentCapabilityView,
  CapabilityApi,
  McpConnectionStatus,
  McpRegistryEntry,
  McpServerConfig,
  McpServerView,
  McpTransportType,
  MigrationAsset,
  MigrationCategory,
  MigrationResult,
  MigrationSourceView,
  SkillOrigin,
  SkillView,
  WebSearchEntry,
  WebSearchEntryInput,
  WebSearchEntrySummary,
  WebSearchEntryView,
  WebSearchKeySource,
} from './capabilities';
import type { TimetableApi } from './timetable';
import type { TasksApi } from './tasks';
import type { TodoApi } from './todo';
import type { MediaApi } from './media';
import type { TerminalApi } from './terminal';
import type { UpdateApi } from './update';
import type { ScreenRegionApi } from './screen-region';
import type { VaultApi } from './layout';
import type { ProjectMemoryApi } from './project-memory';
import type { PromptApi } from './prompt';
import type { RuntimeApi } from './runtimes';
import type { VoiceApi } from './voice';
import type { WindowApi } from './window';
import type { WorkspaceApi } from './workspace';
import type { ReportApi } from './report';

export interface TiAgentApi {
  readonly platform: string;
  capability: CapabilityApi;
  readonly packages: PackageApi;
  readonly todo: TodoApi;
  readonly terminal: TerminalApi;
  readonly version: string;
  /** NSIS 更新安装完成后启动，供界面提示实际运行的版本。 */
  readonly updatedOnLaunch: boolean;
  readonly window: WindowApi;
  /** 渲染层错误上报口：落进主进程的 main-error.log。 */
  readonly report: ReportApi;
  readonly settings: SettingsApi;
  /** 条款接受记录与导出本机数据只在引导的条款接受页使用（见 docs/DEVELOPMENT.md）。 */
  readonly consent: ConsentApi;
  readonly backup: BackupApi;
  /** 设置 › 通用 底部的缓存占用与清理。 */
  readonly cache: CacheApi;
  /** 设置 › 通用 里的本机占用（内存与磁盘）。 */
  readonly usage: UsageApi;
  readonly llm: LlmApi;
  readonly chat: ChatApi;
  readonly media: MediaApi;
  /** 本地开发运行时检测（Python / Node.js / Java / Go）。 */
  readonly runtimes: RuntimeApi;
  /** 语音输入：录音转写。 */
  readonly voice: VoiceApi;
  readonly tasks: TasksApi;
  readonly timetable: TimetableApi;
  readonly workspace: WorkspaceApi;
  readonly session: SessionApi;
  readonly remotes: RemoteApi;
  readonly layout: LayoutApi;
  readonly search: SearchApi;
  readonly notifications: NotificationsApi;
  readonly update: UpdateApi;
  /** 区域截图：框选屏幕一块、标注后插进对话。 */
  readonly screenRegion: ScreenRegionApi;
  /** Obsidian 库：笔记树、读写与「Agent 打开某篇笔记」的事件。 */
  readonly vault: VaultApi;
  /** 项目记忆：每个项目一份，可读可改，外加会话扫描给出的建议。 */
  readonly projectMemory: ProjectMemoryApi;
  /** 提示词优化：把随手写的一句话改写成更清楚的请求。 */
  readonly prompt: PromptApi;
}

export type { WindowState, TrayAction, WindowApi } from './window';
export type { BackupApi, BackupResult } from './backup';
export type { CacheApi, CacheClearResult } from './cache';
export type { UsageApi, LocalUsage, UsageDisk } from './usage';
export type { ConsentApi, ConsentDocument } from './consent';

export type {
  TimetableLesson,
  TimetableState,
  CalendarEventColor,
  CalendarEvent,
  CalendarEventInput,
  TimetableResult,
  TimetableLessonInput,
  TimetableImportInput,
  TimetableImportResult,
  TimetableApi,
} from './timetable';
export { calendarEventColors } from './timetable';

export type { MediaItem, MediaApi } from './media';
export type {
  ScreenRegionApi,
  ScreenRegionResult,
  ScreenRegionOverlayBridge,
  ScreenRegionOverlayState,
  ScreenRegionOverlayPayload,
  ScreenRegionRect,
} from './screen-region';

export type { TaskItem, TaskSaveInput, TaskSchedule, TasksApi } from './tasks';
export { advanceAfterRun, nextRunAt, scheduleIntervalMinutes } from './tasks';

export type {
  CheckpointRestoreView,
  CheckpointView,
  CompactionProgressView,
  SessionBehaviorView,
} from './session';

export type {
  ThemePreference,
  IconPreference,
  ZoomPreference,
  ExperimentKey,
  ContextBudgetTier,
  FontId,
  Locale,
  ContextCompactionPrefs,
  ExperimentState,
  TaskNotificationPrefs,
  SettingsApi,
  SettingsSectionId,
  McpServerStatus,
} from './settings';
export type { FontFaceFile, FontFamilyFiles, FontOption } from './fonts';
export {
  zoomLevels,
  fontSizeMin,
  fontSizeMax,
  fontSizeDefault,
  EXPERIMENT_KEYS,
  CONTEXT_BUDGET_TIERS,
} from './settings';

export type { SandboxTier, AuditEvent, KernelSandboxView, KernelTier } from './permissions';
export { SANDBOX_TIERS, DEFAULT_SANDBOX_TIER } from './permissions';

export type {
  KeybindingMap,
  KeybindingOverrides,
  ShortcutAction,
  ShortcutActionId,
  ShortcutConflict,
  ShortcutScope,
} from './keybindings';

export type {
  LlmModelSettings,
  LlmProviderView,
  LlmSaveInput,
  LlmVerifyInput,
  LlmVerifyResult,
  LlmApi,
  RoutingPolicy,
} from './llm';
export { isLoopbackUrl, authTokenFor, LOCAL_ENDPOINT_HINTS, ROUTING_POLICIES } from './llm';

export type { GlobalSearchResult, SearchApi } from './search';

export type {
  RemoteChannelState,
  RemoteChannelStatus,
  RemoteTask,
  RemoteApi,
  RemoteBrowseResult,
  RemoteConnection,
  RemoteDirectoryEntry,
  RemoteDraft,
  RemotePortEntry,
  RemotePortTunnel,
  RemotePortsState,
  RemotePrepare,
  RemoteProbe,
  RemoteSetupProgress,
  RemoteSetupStep,
  SshConfigHost,
} from './remotes';

export type {
  NotificationSource,
  NotificationFilter,
  NotificationItem,
  NotificationState,
  NotificationsApi,
} from './notifications';

export type {
  ChatAskInput,
  ChatComment,
  ChatMediaView,
  ChatCommandView,
  ChatSlashCommand,
  ChatApi,
  FileChangeSummary,
  FileChangeDetail,
  TurnChanges,
  UncommittedChanges,
} from './chat';

export type {
  ExtensionSessionState,
  ExtensionUiEvent,
  ExtensionUiReply,
  ExtensionUiRequest,
  NpmRegistry,
  NpmRuntimeState,
  PackageApi,
  PackageProgress,
  PackageProvides,
  PackageResourceToggles,
  PackageSettings,
  PiPackageView,
} from './packages';

export type {
  DocumentContent,
  OfficeExportInfo,
  OfficeExportProgress,
  OfficeExportEvent,
} from './documents';

export type {
  WorkspaceEntry,
  WorkspaceState,
  WorkspaceCreateInput,
  WorkspaceApi,
  ProjectGitStatus,
  ImportProgressEvent,
} from './workspace';
export { workspaceArchiveId } from './workspace';

export type {
  AgentToolOutput,
  AgentToolResult,
  ChatScope,
  ChatSessionSummary,
  ContextUsageView,
  WorkspaceChat,
  SessionApi,
  RunEvent,
  RunStatus,
  ChatMessage,
  ChatStreamEvent,
  ChatStreamGrowth,
  MainSessionCommand,
  SessionCommandName,
} from './session';

export { SESSION_COMMANDS, parseSessionCommand } from './session';

export type {
  TabKind,
  TabId,
  SplitOrientation,
  GroupNode,
  SplitNode,
  LayoutNode,
  WorkbenchLayout,
  LayoutApi,
} from './layout';

export type { TodoStatus, TodoItem, TodoState, TodoSaveInput, TodoApi } from './todo';

export type { UpdateApi, UpdateSnapshot, UpdatePhase, UpdateReason } from './update';
export type { VoiceApi, VoicePolishMode, VoicePolishSettings, VoiceTranscription } from './voice';
export { VOICE_POLISH_MODES } from './voice';
