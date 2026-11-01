// 更新后重入只提示一句「已更新到最新版本」：不比对更新内容，也不展示条目。
// 记下当前版本，同版本再次启动不再提示；跨版本升级（跳版）同样提示一次。
const lastSeenKey = 'ti-agent.release-notes.last-seen';

/** 版本号比较（只看前三段，缺位当 0）。 */
function compare(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let index = 0; index < 3; index++)
    if (left[index] !== right[index]) return (left[index] ?? 0) - (right[index] ?? 0);
  return 0;
}

/**
 * 是否刚更新过：上次记录的版本低于当前版本。
 * 首次安装（没有记录）不提示；同版本再次启动不提示；降级也不提示。
 */
export function takePendingUpdate(current: string): boolean {
  const lastSeen = localStorage.getItem(lastSeenKey);
  localStorage.setItem(lastSeenKey, current);
  if (lastSeen === null) return false;
  return compare(current, lastSeen) > 0;
}
