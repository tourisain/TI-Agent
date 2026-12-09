// 内联图片预览缓存：composer 暂存与历史消息共用同一 id → data URL 映射，
// 应用会话内避免重复经 IPC 拉取缩略图。

const previews = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();

// 缓存上限：每条 data URL 单张可达 MB 级，长会话里看过的图全留着会把渲染进程内存顶起来。
const PREVIEW_CACHE_MAX = 32;

/** 写入预览缓存；超出上限按插入顺序淘汰最旧的一条（Map 的迭代顺序就是插入顺序）。 */
function cachePreview(id: string, url: string): void {
  previews.set(id, url);
  while (previews.size > PREVIEW_CACHE_MAX) {
    const oldest = previews.keys().next();
    if (oldest.done) break;
    previews.delete(oldest.value);
  }
}

export function setChatMediaPreview(id: string, url: string | null): void {
  if (url) cachePreview(id, url);
}

export function getChatMediaPreview(id: string): string | undefined {
  return previews.get(id);
}

export function ensureChatMediaPreview(id: string): Promise<string | null> {
  const cached = previews.get(id);
  if (cached) return Promise.resolve(cached);
  const inflight = pending.get(id);
  if (inflight) return inflight;
  if (!window.tiAgent) return Promise.resolve(null);
  const request = window.tiAgent.chat
    .readMediaPreview(id)
    .then((url) => {
      if (url) cachePreview(id, url);
      return url;
    })
    .finally(() => {
      pending.delete(id);
    });
  pending.set(id, request);
  return request;
}
