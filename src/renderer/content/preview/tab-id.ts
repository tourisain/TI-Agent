/** preview:{entryId}（工作区条目）。 */
export type PreviewTabTarget = { entryId: string };

/** 解析预览标签键；载荷为空或 kind 不符时返回 null。 */
export function parsePreviewTabId(tabId: string): PreviewTabTarget | null {
  if (!tabId.startsWith('preview:')) return null;
  const payload = tabId.slice('preview:'.length);
  return payload ? { entryId: payload } : null;
}
