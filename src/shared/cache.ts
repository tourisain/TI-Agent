/** 设置 › 通用 底部的缓存占用与清理：按类目列出可清理的东西。 */
export interface CacheApi {
  /** 各缓存类目的占用清单（量一次要扫盘，界面据此显示）。 */
  list(): Promise<readonly CacheEntry[]>;
  /** 全部类目加起来占多少字节。 */
  getSize(): Promise<number>;
  /** 全清一遍。 */
  clear(): Promise<CacheClearResult>;
  /** 只清某一类。 */
  clearItem(id: string): Promise<CacheClearResult>;
}

/** 一个可清理的缓存类目。 */
export interface CacheEntry {
  id: string;
  /** 界面上的名字。 */
  label: string;
  /** 清掉会失去什么：说清楚再让用户点。 */
  description: string;
  /** 占用字节。 */
  bytes: number;
}

export interface CacheClearResult {
  freed: number;
  /** 有文件被占住没能删掉：Chromium 继续用它们，重启应用后可再清一次。 */
  blocked: boolean;
}
