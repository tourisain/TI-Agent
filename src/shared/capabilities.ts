// 能力层契约（MCP 与 Skills）：main 拥有连接与启停事实，renderer 只持镜像。

/**
 * Skill 的来处：builtin 是 TI Agent 写进 ~/.ti-agent/skills 的内置技能；user 是本机目录里用户自己放的
 * （~/.ti-agent/skills 其余条目与 ~/.agents/skills）；package 来自 Pi package；project 来自某个本地项目
 * （Pi 认的 .agents/skills、.pi/skills，加上 TI Agent 认的 .agent/skills）。
 */
export type SkillOrigin = 'builtin' | 'user' | 'package' | 'project';

export interface SkillDependency {
  status: 'missing' | 'installing' | 'ready' | 'error';
  phase?: string;
  received?: number;
  total?: number;
  error?: string;
}

/** 内置 Python 运行时（设置 › Skills 显示；装好后 python 命令直接可用）。 */
export interface PythonRuntimeView {
  /** 解释器是否就绪。 */
  ready: boolean;
  /** 解释器版本（如 3.12.10）。 */
  version: string;
  /** 解释器绝对路径；没就绪时为空。 */
  path: string;
}

/** 已发现的 Skill（agentskills.io 规范的 SKILL.md 目录；同名时项目覆盖全局）。 */
export interface SkillView {
  /** 唯一标识，即 SKILL.md 的绝对路径：启停、查看与上传都用它（主进程只认清单里有的）。 */
  id: string;
  name: string;
  /** frontmatter 的 description，进入模型侧索引。 */
  description: string;
  enabled: boolean;
  /** SKILL.md 的绝对路径（供 UI 展示来源）。 */
  path: string;
  origin: SkillOrigin;
  /** origin 为 package / project 时所属的包或项目；同组的 Skill 在设置页归在一起。 */
  group?: { id: string; label: string };
  /** 不能单独开启的原因（所属包未启用、包关闭了 Skills、被安全扫描拦下）；有值时开关只读。 */
  lockedReason?: string;
  /** 安全扫描标出的可疑措辞：只提示，不拦。 */
  warning?: string;
  dependency?: SkillDependency;
  /** 内置技能被用户改过：改过就不再被应用内的版本盖回去。 */
  userEdited?: boolean;
}

export type McpConnectionStatus = 'connecting' | 'connected' | 'disconnected' | 'error';

/** MCP 的传输方式：stdio = 本地命令；http = 远程 streamable HTTP。 */
export type McpTransportType = 'stdio' | 'http';

/** MCP 服务器配置（持久化；stdio 用 command/args/env，http 用 url 与可选 token）。 */
export interface McpServerConfig {
  id: string;
  name: string;
  type: McpTransportType;
  command: string;
  args: string[];
  env: Record<string, string>;
  /** http 传输的地址（stdio 为空）。 */
  url?: string;
  /** http 传输的 Bearer 令牌（stdio 为空；随配置存进加密文件）。 */
  token?: string;
  enabled: boolean;
}

/** MCP 服务器的运行视图（配置 + 当前连接状态）。 */
export interface McpServerView {
  id: string;
  name: string;
  /** 传输方式（设置页要显示是本地命令还是远程地址）。 */
  type: McpTransportType;
  /** http 传输的地址（stdio 为空）。 */
  url?: string;
  enabled: boolean;
  status: McpConnectionStatus;
  /** 已连接时暴露给模型的工具数（被安全扫描拦下的不算）；未知为 null。 */
  toolCount: number | null;
  error: string | null;
  /** 被安全扫描拦下、未暴露给模型的工具及原因。 */
  blocked?: { name: string; reason: string }[];
}

/** MCP registry 里的一条服务器（设置页「从 registry 添加」用）。 */
export interface McpRegistryEntry {
  /** registry 里的名字（形如 com.pulsemcp/xxx）。 */
  name: string;
  /** 建议的本地名称（去掉命名空间前缀、非法字符换成连字符）。 */
  suggestedName: string;
  title?: string;
  description?: string;
  version?: string;
  homepage?: string;
  /** 传输方式：stdio 条目给 command/args，http 条目给 url。 */
  type: McpTransportType;
  command?: string;
  args?: string[];
  url?: string;
  /** 需要用户自己填的环境变量（只给名字，不给值）。 */
  env?: { name: string; required: boolean }[];
}

/** Agent 内置能力的运行视图（工具表 + 启用态，设置 › 内置能力）。 */
export interface AgentCapabilityView {
  /** 工具名，模型侧唯一标识。 */
  name: string;
  /** 面向人的显示名（设置页标题；工具名降级为次要标识）。 */
  label: string;
  /** 所属领域 id，设置页按域分组与批量开关。 */
  domain: string;
  domainLabel: string;
  /** 提供给模型的工具描述（UI 摘要）。 */
  description: string;
  enabled: boolean;
  /** 常驻能力：被其他工具依赖，不可关闭（UI 只读展示 + 原因）。 */
  lockedReason?: string;
}

/**
 * WebSearch 的搜索服务配置条目（设置 › 内置能力 › 「网络」分组，同类型可存多条）：
 * brave 固定走 Brave 为大模型设计的 LLM Context 端点（res/v1/llm/context）；
 * google 用平台凭据；custom 为返回 { results: [{ title, url, content }] } JSON
 * （SearXNG 兼容格式）的任意端点，headers 适配用户自备的鉴权/加密策略；
 * deepseek 用官方自研搜索引擎，useForFetch 决定 web_fetch 是否也走其 Fetch 接口。
 * 当前使用哪一条由聊天输入框左下角的选择记录，设置页只做增删改。
 */
export type WebSearchEntry =
  | { id: string; name: string; provider: 'brave'; apiKey: string }
  | { id: string; name: string; provider: 'google'; apiKey: string; cx: string }
  | { id: string; name: string; provider: 'custom'; url: string; headers?: Record<string, string> }
  | { id: string; name: string; provider: 'deepseek'; apiKey: string; useForFetch: boolean };

/** 保存入参：id 省略表示新建（新建即选中）。Omit 需分布到各判别分支，否则丢失判别字段。 */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type WebSearchEntryInput = DistributiveOmit<WebSearchEntry, 'id'> & { id?: string };

/**
 * 设置页看到的条目：**密钥与自定义请求头脱敏**，真值不出主进程。
 *
 * 隐私条款承诺的是「API Key 与令牌只在主进程内使用」—— 界面只拿到「配没配」。
 * hasKey / hasHeaders 就是「配没配」；表单里留空表示不改，动过就覆盖。
 */
export type WebSearchEntryView =
  | { id: string; name: string; provider: 'brave'; hasKey: boolean }
  | { id: string; name: string; provider: 'google'; hasKey: boolean; cx: string }
  | { id: string; name: string; provider: 'custom'; url: string; hasHeaders: boolean }
  | { id: string; name: string; provider: 'deepseek'; hasKey: boolean; useForFetch: boolean };

/** 聊天侧选择器用的脱敏条目：只有标识与类型，不含密钥与自定义请求头。 */
export interface WebSearchEntrySummary {
  id: string;
  name: string;
  provider: WebSearchEntry['provider'];
}

/** 可导入搜索密钥的 DeepSeek 模型供应商（只含标识，不含密钥）。 */
export interface WebSearchKeySource {
  id: string;
  name: string;
}

/** 上传本地 Skill 到远端项目的结果。 */
export interface RemoteSkillUpload {
  /** 远端目标目录，例如 /root/proj/.ti-agent/skills/lint。 */
  path: string;
  /** 写入的文件数（含附属文件）。 */
  files: number;
}

// ===== agent 迁移（设置 › 内置能力 › 从其它 Agent 迁移） =====

/** 可迁移的资产类别：全局指令、技能、MCP 服务器、会话历史。 */
export type MigrationCategory = 'instruction' | 'skills' | 'mcp' | 'sessions';

/** 一个待迁移条目（扫描结果里的一项）。 */
export interface MigrationAsset {
  /** 稳定标识：技能名 / MCP 名 / 指令文件名 / 会话 id。 */
  id: string;
  label: string;
  /** 来源路径：技能是目录，其余是文件；MCP 配置挂在来源上，没有单条路径。 */
  path?: string;
}

/** 远程技能库的候选（只含路径清单，正文在安装时才下载）。 */
export interface RemoteSkillView {
  id: string;
  name: string;
  slug: string;
  repo: string;
  path: string;
  sourceId: string;
  sourceLabel: string;
  /** 本地已有同名技能：跳过，不覆盖。 */
  exists: boolean;
}

export interface SkillRegistryScanView {
  candidates: RemoteSkillView[];
  sources: {
    id: string;
    label: string;
    repo: string;
    found: number;
    truncated: number;
    error: string | null;
  }[];
}

export interface SkillRegistryInstallView {
  installed: string[];
  skipped: string[];
  blocked: { name: string; reason: string }[];
  failed: { name: string; reason: string }[];
}

/** 已授权设备：公钥指纹就是凭证，撤销即删除这条记录。 */
export interface PairedDeviceView {
  id: string;
  name: string;
  fingerprint: string;
  pairedAt: number;
  lastSeenAt: number | null;
}

export interface DeviceSummaryView {
  /** 本机指纹：配对时让对方核对，防止中间人。 */
  fingerprint: string;
  devices: PairedDeviceView[];
}

export interface DevicePairingView {
  fingerprint: string;
  code: string;
  port: number;
  expiresAt: number;
}

/** 一个来源 agent 的扫描结果。 */
export interface MigrationSourceView {
  id: string;
  label: string;
  /** 各类别的条目清单；该来源没有的类别是空数组。 */
  assets: Record<MigrationCategory, MigrationAsset[]>;
  /** 探测到来源但没有可迁内容时的说明。 */
  note?: string;
}

/** 一次迁移的结果（来源 × 类别各一条）。 */
export interface MigrationResult {
  sourceId: string;
  sourceLabel: string;
  category: MigrationCategory;
  /** 实际导入的条目数。 */
  imported: number;
  /** 跳过的条目数（同名已存在、没有可迁内容等）。 */
  skipped: number;
  /** 需要人知道的提示（超长截断、部分条目解析失败等）。 */
  warnings: string[];
}

export interface CapabilityApi {
  needsSetup(): Promise<boolean>;
  completeSetup(): Promise<void>;
  listSkills(): Promise<SkillView[]>;
  /** 启停 Skill（id 取自清单）；返回最新列表（未知 id 抛错）。 */
  setSkillEnabled(id: string, enabled: boolean): Promise<SkillView[]>;
  installSkillDependencies(name: string): Promise<SkillView[]>;
  cancelSkillInstallation(name: string): Promise<void>;
  /** 内置 Python 运行时状态（是否就绪、版本、绝对路径）。 */
  pythonRuntime(): Promise<PythonRuntimeView>;
  /** 安装内置 Python 运行时（解释器本体）；返回装好后的状态。 */
  installPythonRuntime(): Promise<PythonRuntimeView>;
  /** 读取 SKILL.md 全文；id 必须在清单里，主进程不读清单外的路径。 */
  readSkill(id: string): Promise<string>;
  /** 改写 SKILL.md（只能改全局技能目录里的）；返回最新列表。 */
  writeSkill(id: string, content: string): Promise<SkillView[]>;
  /** 内置技能恢复默认：把应用内的版本写回去。 */
  restoreSkill(name: string): Promise<SkillView[]>;
  /** 在系统文件管理器中显示 SKILL.md 所在位置。 */
  revealSkill(id: string): Promise<void>;
  /** 把本地 Skill 目录（含附属文件）上传到远端项目的 .ti-agent/skills/<name>/；
   *  目标已存在且 overwrite=false 时抛「远端已存在：…」，供渲染端二次确认。 */
  uploadSkillToRemote(
    id: string,
    remotePath: string,
    overwrite: boolean,
  ): Promise<RemoteSkillUpload>;
  listMcpServers(): Promise<McpServerView[]>;
  addMcpServer(config: {
    name: string;
    type?: McpTransportType;
    command?: string;
    args?: string[];
    env?: Record<string, string>;
    url?: string;
    token?: string;
  }): Promise<McpServerView[]>;
  /** 启停或改配置；改配置会重连。 */
  updateMcpServer(
    id: string,
    patch: {
      name?: string;
      type?: McpTransportType;
      command?: string;
      args?: string[];
      env?: Record<string, string>;
      url?: string;
      token?: string;
      enabled?: boolean;
    },
  ): Promise<McpServerView[]>;
  /** 在 MCP registry 里搜服务器（联网；离线模式下会被挡下）。 */
  searchMcpRegistry(query: string): Promise<McpRegistryEntry[]>;
  removeMcpServer(id: string): Promise<McpServerView[]>;
  /** 显式重连并刷新工具列表（连接失败时给模型明确的不可用边界）。 */
  refreshMcpServer(id: string): Promise<McpServerView[]>;
  listBuiltinCapabilities(): Promise<AgentCapabilityView[]>;
  /** 单个内置能力启停；返回最新清单（未知名或常驻能力抛错）。 */
  setBuiltinCapability(name: string, enabled: boolean): Promise<AgentCapabilityView[]>;
  /** 按领域批量启停（跳过常驻能力）；返回最新清单。 */
  setBuiltinDomain(domain: string, enabled: boolean): Promise<AgentCapabilityView[]>;
  /** 已保存的全部搜索服务配置（脱敏：密钥不出主进程）；增删改在设置弹窗，选择在聊天侧。 */
  listWebSearchEntries(): Promise<WebSearchEntryView[]>;
  /** 聊天侧选择器的数据：脱敏条目与当前选中（工具停用或悬空 id 视为未选）。 */
  listWebSearchOptions(): Promise<{ entries: WebSearchEntrySummary[]; selectedId: string | null }>;
  /** 搜索配置或内置工具开关变化后通知，返回退订函数。 */
  onWebSearchChanged(listener: () => void): () => void;
  /** 新建（省略 id，新建即选中）或更新一条配置；返回最新列表（脱敏）。 */
  saveWebSearchEntry(entry: WebSearchEntryInput): Promise<WebSearchEntryView[]>;
  /** 删除一条配置；删的是选中项时自动回落到剩余第一条；返回最新列表（脱敏）。 */
  removeWebSearchEntry(id: string): Promise<WebSearchEntryView[]>;
  /** 聊天侧选择当前使用的配置；选择即视为要用搜索，顺带启用 web_search 工具；
   *  传 null 表示关闭联网搜索。 */
  selectWebSearchEntry(id: string | null): Promise<void>;
  /** 可导入密钥的 DeepSeek 模型供应商（不含密钥）；使用中的排最前。 */
  listWebSearchKeySources(): Promise<WebSearchKeySource[]>;
  /** 从指定 DeepSeek 模型供应商复制一份搜索配置（密钥在主进程内部搬）；不可用时返回 null。 */
  importWebSearchKey(providerId: string): Promise<WebSearchEntryView[] | null>;
  /** 扫描本机已装的其它 agent 软件，列出可迁移的指令/技能/MCP/会话（只读，不读会话正文）。 */
  /** 扫描远程技能库（每仓库一次请求，只取路径清单）。 */
  scanSkillRegistry(): Promise<SkillRegistryScanView>;
  /** 安装选中的远程技能；被投毒扫描拦下的不会留下文件。 */
  installRegistrySkills(ids: string[]): Promise<SkillRegistryInstallView>;
  /** 本机设备身份指纹与已授权设备清单。 */
  deviceSummary(): Promise<DeviceSummaryView>;
  /** 打开一次配对窗口（短窗口、有限次尝试），返回配对码与端口。 */
  startDevicePairing(): Promise<DevicePairingView>;
  stopDevicePairing(): Promise<void>;
  /** 作为被邀请方配对：校验对方证明后才发送自己的证明。 */
  pairDevice(input: {
    host: string;
    port: number;
    code: string;
    name: string;
  }): Promise<PairedDeviceView>;
  /** 撤销某台设备的授权；返回最新清单。 */
  removePairedDevice(id: string): Promise<PairedDeviceView[]>;
  scanMigrationSources(): Promise<MigrationSourceView[]>;
  /** 执行迁移：把选中的来源与类别的资产导入 TI Agent；同名跳过，不覆盖已有配置。 */
  runMigration(input: {
    sources: string[];
    categories: MigrationCategory[];
  }): Promise<MigrationResult[]>;
}
