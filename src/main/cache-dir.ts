import { app } from 'electron';
import { join } from 'node:path';

/**
 * 代码检索缓存的目录（仓库符号表与语义向量表都在这里）。
 *
 * 目录名不能叫 cache：Windows 的文件系统不区分大小写，userData 下 Chromium 已经有一个
 * 'Cache' 目录，我们的 'cache' 会直接落进它里面 —— 界面缓存一清，索引跟着没了；
 * 统计时同一份字节也会被算两遍（界面缓存一次、仓库索引一次）。
 */
export function repoIndexCacheDirectory(): string {
  return join(app.getPath('userData'), 'agent-cache', 'repo-index');
}
