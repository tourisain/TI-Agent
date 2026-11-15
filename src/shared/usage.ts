/** 本机占用：设置 › 通用 里的「本机资源」面板。 */
export interface UsageApi {
  /** 量一次本机占用：内存与磁盘。量盘要扫目录，界面按需调用。 */
  local(): Promise<LocalUsage>;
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
