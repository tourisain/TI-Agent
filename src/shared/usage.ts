/** 本机占用：设置 › 通用 里的「本机资源」面板。 */
export interface UsageApi {
  /** 量一次本机占用：内存与磁盘。量盘要扫目录，界面按需调用。 */
  local(): Promise<LocalUsage>;
  /** 本机用量统计：今天、累计与按模型。 */
  summary(): Promise<UsageSummary>;
  /** 各服务商的余额；没开放余额接口的会说清楚。 */
  balances(): Promise<BalanceView[]>;
}

export interface LocalUsage {
  /** 应用所有进程加起来占的内存（字节）。 */
  memoryBytes: number;
  /** 应用当前有几个进程（主进程、渲染进程、工具进程等）。 */
  processCount: number;
  disk: UsageDisk;
}

export interface UsageDisk {
  /** 应用数据目录（含会话、缓存、凭据与数据库）。 */
  appDataBytes: number;
  /** 工作目录（默认「文档\TI Agent」）。 */
  workspaceBytes: number;
  /** 对话记录：内核的 JSONL 会话文件。 */
  sessionsBytes: number;
}

/** 一次模型回复的用量。 */
export interface UsageEntry {
  /** 时间戳（毫秒）。 */
  ts: number;
  model: string;
  provider: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** 费用（内核按价格表估的，或厂商自己报的）。 */
  cost: number;
  /** 费用是不是厂商报的（false＝按本地价格表估的）。 */
  costFromProvider: boolean;
}

export interface UsageTotals {
  requests: number;
  input: number;
  output: number;
  tokens: number;
  cost: number;
}

export interface UsageModelRow extends UsageTotals {
  model: string;
  provider: string;
}

export interface UsageSummary {
  today: UsageTotals;
  total: UsageTotals;
  byModel: UsageModelRow[];
  /** 扫到多少条回复记录、扫了多少个会话文件。 */
  records: number;
  files: number;
  /** 什么都没扫到时的说明（没有会话 / 目录不存在）。 */
  emptyReason: string | null;
  /** 扫描有截断时为 true（会话太多或文件太大）。 */
  truncated: boolean;
}

/** 余额查询结果。 */
export interface BalanceView {
  providerId: string;
  name: string;
  status: 'ok' | 'unsupported' | 'error' | 'offline';
  /** 余额（status=ok 时有值）。 */
  balance?: number;
  currency?: string;
  /** 说清楚为什么没有余额。 */
  detail?: string;
}
