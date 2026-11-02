// 侧边栏项目行旁的 Git 状态芯片（试验功能「侧边栏 Git」，默认关闭）。
//
// 显示当前分支与工作区改动条目数；点开看这个项目的未提交改动。
import { useEffect, useState } from 'react';
import { GitBranch } from 'lucide-react';
import type { ProjectGitStatus } from '../../shared/api';
import { useExperimentEnabled } from '../features/settings/experimental';
import { openTarget } from '../workbench/open-target';
import { reviewTabId } from '../content/review/tab-id';
import { t } from '../app/i18n';

export function GitStatusChip({
  projectId,
  sessionId,
}: {
  projectId: string;
  /** 项目下任一会话：工作区改动按会话的工作目录读，项目内会话同目录。 */
  sessionId: string | null;
}) {
  const enabled = useExperimentEnabled('git-sidebar');
  const [status, setStatus] = useState<ProjectGitStatus | null>(null);

  useEffect(() => {
    if (!enabled || !window.tiAgent) {
      setStatus(null);
      return;
    }
    let alive = true;
    void window.tiAgent.workspace
      .projectGitStatus(projectId)
      .then((value) => {
        if (alive) setStatus(value);
      })
      .catch(() => {
        if (alive) setStatus(null);
      });
    return () => {
      alive = false;
    };
  }, [enabled, projectId]);

  // 没有会话就没有可看的改动面板：这种项目上不渲染，别给一个点了没反应的按钮。
  if (!enabled || !sessionId || !status || (!status.branch && status.changed === null)) return null;
  const changed =
    status.changed === null ? null : t('auto.3b9d7a69', '{{0}} 处改动', { 0: status.changed });
  // 领先/落后远端的提交数：只读本地记录的上游位置，不联网。
  const tracking =
    status.ahead || status.behind
      ? [status.ahead ? `↑${status.ahead}` : null, status.behind ? `↓${status.behind}` : null]
          .filter(Boolean)
          .join(' ')
      : null;
  const label = [status.branch, changed, tracking].filter(Boolean).join(' · ');

  return (
    <button
      aria-label={t('auto.71b9cb91', '{{0}}（查看工作区改动）', { 0: label })}
      className="flex min-w-0 shrink-0 items-center gap-1 rounded-chip px-1.5 py-0.5 text-2xs text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink"
      onClick={() => {
        openTarget(reviewTabId({ kind: 'uncommitted', sessionId }), { aside: true });
      }}
      title={label}
      type="button"
    >
      <GitBranch aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  );
}
