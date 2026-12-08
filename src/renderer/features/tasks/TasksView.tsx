import { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import type { TaskItem } from '../../../shared/api';
import { TimetableView } from '../timetable';
import { Button } from '../../components/ui/button';
import { DesktopOnlyNotice } from '../../components/ui/desktop-only-notice';
import { Switch } from '../../components/ui/beautifului/atoms/Switch';
import { cn } from '../../lib/utils';
import { useNavigationStore } from '../../navigation/view';
import { errorText, useWorkspaceStore } from '../../workspace/store';
import { errorTitle, showToast } from '../../app/toasts';
import { TaskDialog } from './TaskDialog';
import { formatMoment, scheduleText } from './task-format';
import { t } from '../../app/i18n';

type TasksTab = 'timetable' | 'tasks';

export function TasksView({ onOpenTodo }: { onOpenTodo?: (todoId: string) => void }) {
  if (!window.tiAgent) {
    return (
      <DesktopOnlyNotice
        description={t('auto.e7b94cea', '本地课表与定时任务不会暴露给浏览器。')}
        title={t('auto.805aebf6', '任务仅在 TI Agent 桌面端可用')}
      />
    );
  }
  return <DesktopTasksView onOpenTodo={onOpenTodo} />;
}

function DesktopTasksView({ onOpenTodo }: { onOpenTodo?: (todoId: string) => void }) {
  const api = window.tiAgent!.tasks;
  const entries = useWorkspaceStore((state) => state.workspace.entries);
  const projects = useMemo(
    () =>
      entries
        .filter((entry) => entry.kind === 'project')
        .map((entry) => ({ id: entry.id, name: entry.name })),
    [entries],
  );
  const [tab, setTab] = useState<TasksTab>('timetable');
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<TaskItem | null>(null);
  const [creating, setCreating] = useState(false);
  // 立即运行要挡住重复点击：一轮模型回答可能要跑很久。
  const [runningId, setRunningId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);

  const refresh = useCallback(async () => {
    try {
      setTasks([...(await api.list())]);
      setError(null);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void refresh();
    // 后台定时任务跑完会广播一次：列表里的上次/下次执行时间跟着刷新。
    return api.onChanged(() => void refresh());
  }, [api, refresh]);

  const toggle = async (task: TaskItem, enabled: boolean) => {
    try {
      await api.setEnabled(task.id, enabled);
      await refresh();
    } catch (reason) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(reason) });
    }
  };

  const remove = async (task: TaskItem) => {
    try {
      await api.remove(task.id);
      await refresh();
    } catch (reason) {
      showToast({ variant: 'error', title: errorTitle.delete, description: errorText(reason) });
    }
  };

  const runNow = async (task: TaskItem) => {
    setRunningId(task.id);
    try {
      await api.runNow(task.id);
    } catch (reason) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(reason) });
    } finally {
      setRunningId(null);
      await refresh();
    }
  };

  const submitRename = async () => {
    const pending = renaming;
    if (!pending) return;
    const name = pending.value.trim();
    setRenaming(null);
    if (!name) return;
    try {
      await api.rename(pending.id, name);
      await refresh();
    } catch (reason) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(reason) });
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <header className="flex items-center gap-2 border-b border-line bg-surface px-4 py-2 max-md:px-3">
        <h1 className="text-lg font-semibold tracking-tight">{t('auto.5253040d', '任务')}</h1>
        <div className="flex items-center rounded-control bg-hover-2 p-0.5">
          {(
            [
              ['timetable', t('auto.2e325032', '课表')],
              ['tasks', t('auto.5253040d', '任务')],
            ] as const
          ).map(([value, label]) => (
            <button
              className={cn(
                'h-7 rounded px-3 text-xs font-medium transition-colors',
                tab === value ? 'bg-surface shadow-hairline' : 'text-ink-3 hover:text-ink',
              )}
              key={value}
              onClick={() => setTab(value)}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === 'tasks' ? (
          <Button className="ml-auto" onClick={() => setCreating(true)} size="sm">
            <Plus />
            {t('auto.6bee2372', '新建任务')}
          </Button>
        ) : null}
      </header>

      {/* 两页都常驻：来回切页签时课表不用重新读一遍，选中的教学周也不会丢。 */}
      <div className="min-h-0 flex-1" hidden={tab !== 'timetable'}>
        <TimetableView onOpenTodo={onOpenTodo} />
      </div>
      <div
        className="min-h-0 flex-1 overflow-y-auto px-4 py-3 max-md:px-3"
        hidden={tab !== 'tasks'}
      >
        {error ? (
          <p className="mb-2 text-xs text-red" role="alert">
            {error}
          </p>
        ) : null}
        {tasks.length === 0 ? (
          <div className="grid place-items-center gap-1.5 p-8 text-center">
            <p className="text-13 text-ink-2">
              {loading ? t('auto.9614cad8', '正在读取任务…') : t('auto.bfb19e29', '还没有任务')}
            </p>
            <p className="max-w-sm text-xs leading-relaxed text-ink-3">
              {t(
                'auto.28223230',
                '新建一个任务，写好提示词与时间；到点后应用会自动建一条会话执行它，结果留在会话里。',
              )}
            </p>
          </div>
        ) : (
          <ul className="grid gap-2">
            {tasks.map((task) => (
              <li className="grid gap-1 rounded-card border border-line px-3 py-2" key={task.id}>
                <div className="flex items-center gap-2">
                  {renaming?.id === task.id ? (
                    <input
                      aria-label={t('tasks.rename', '重命名')}
                      autoFocus
                      className="min-w-0 flex-1 rounded border border-line bg-surface px-1.5 py-0.5 text-13 text-ink"
                      onBlur={() => setRenaming(null)}
                      onChange={(event) => setRenaming({ id: task.id, value: event.target.value })}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') void submitRename();
                        if (event.key === 'Escape') setRenaming(null);
                      }}
                      value={renaming.value}
                    />
                  ) : (
                    <button
                      className="min-w-0 flex-1 truncate text-left text-13 font-medium text-ink hover:underline"
                      onClick={() => setRenaming({ id: task.id, value: task.name })}
                      title={t('tasks.rename', '重命名')}
                      type="button"
                    >
                      {task.name}
                    </button>
                  )}
                  <Button
                    aria-label={t('tasks.runNowTask', '立即运行 {{0}}', { 0: task.name })}
                    disabled={runningId === task.id}
                    onClick={() => void runNow(task)}
                    size="icon-xs"
                    title={t('tasks.runNow', '立即运行')}
                    variant="ghost"
                  >
                    <Play />
                  </Button>
                  <Switch
                    checked={task.enabled}
                    label={t('auto.fc8feec0', '启用 {{0}}', { 0: task.name })}
                    onChange={(next) => void toggle(task, next)}
                  />
                  <Button
                    aria-label={t('auto.43478e8a', '编辑 {{0}}', { 0: task.name })}
                    onClick={() => setEditing(task)}
                    size="icon-xs"
                    title={t('auto.05183656', '编辑')}
                    variant="ghost"
                  >
                    <Pencil />
                  </Button>
                  <Button
                    aria-label={t('auto.13620aeb', '删除 {{0}}', { 0: task.name })}
                    onClick={() => void remove(task)}
                    size="icon-xs"
                    title={t('auto.2f9daa82', '删除')}
                    variant="ghost"
                  >
                    <Trash2 />
                  </Button>
                  {task.lastSessionId ? (
                    <Button
                      aria-label={t('tasks.openResult', '查看结果')}
                      onClick={() =>
                        useNavigationStore.getState().openChat(task.lastSessionId!, task.projectId)
                      }
                      size="icon-xs"
                      title={t('tasks.openResult', '查看结果')}
                      variant="ghost"
                    >
                      <ExternalLink />
                    </Button>
                  ) : null}
                </div>
                <p className="text-2xs text-ink-3">
                  {[
                    scheduleText(task.schedule),
                    t('auto.a983ad72', '上次 {{0}}', { 0: formatMoment(task.lastRunAt) }),
                    t('auto.77783695', '下次 {{0}}', {
                      0: !task.enabled
                        ? t('auto.a8c3698b', '已停用')
                        : task.nextRunAt
                          ? formatMoment(task.nextRunAt)
                          : t('auto.d79b1d0e', '已结束'),
                    }),
                  ].join(' · ')}
                </p>
                {task.lastError ? (
                  <p className="text-2xs text-red">
                    {t('auto.9a53515b', '上次执行失败：{{0}}', { 0: task.lastError })}
                  </p>
                ) : null}
                {task.runs.length ? (
                  <p className="text-2xs text-ink-3">
                    {t('tasks.runHistory', '最近执行：{{0}}', {
                      0: task.runs
                        .slice(0, 3)
                        .map((run) => `${formatMoment(run.at)} ${run.ok ? '✓' : '✗'}`)
                        .join(' · '),
                    })}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      {creating || editing ? (
        <TaskDialog
          key={editing?.id ?? 'new'}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={() => {
            setCreating(false);
            setEditing(null);
            void refresh();
          }}
          projects={projects}
          task={editing}
        />
      ) : null}
    </div>
  );
}
