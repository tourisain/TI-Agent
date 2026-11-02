import { useEffect, useMemo, useState } from 'react';
import { Eye, Folder, Search, Trash2 } from 'lucide-react';
import type { ChatSessionSummary } from '../../../../shared/api';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../components/ui/select';
import { errorText, useWorkspaceStore } from '../../../workspace/store';
import { errorTitle, showToast } from '../../../app/toasts';
import { refreshSessionLists, useSessions, updateSession } from '../../../sessions/store';
import { useNavigationStore } from '../../../navigation/view';
import { SectionHeader } from '../SectionHeader';
import { SettingsGroup } from '../SettingsGroup';
import { t } from '../../../app/i18n';

/** 项目筛选哨兵：Radix Select 不接受空串，「全部」与「随聊」（无项目）各用一个哨兵值。 */
const allProjects = '__all__';
const generalProject = '__general__';

type Group = { id: string | null; name: string; sessions: ChatSessionSummary[] };

export function ArchivedSection() {
  const [sessions, setSessions] = useState<ChatSessionSummary[] | null>(null);
  const [query, setQuery] = useState('');
  const [projectFilter, setProjectFilter] = useState(allProjects);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{ kind: 'one'; id: string } | { kind: 'all' } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const entries = useWorkspaceStore((state) => state.workspace.entries);

  const reload = async () => setSessions(await window.tiAgent!.session.archived());

  useEffect(() => {
    let active = true;
    if (!window.tiAgent) {
      setSessions([]);
      return;
    }
    void window.tiAgent.session
      .archived()
      .then((list) => {
        if (active) setSessions(list);
      })
      .catch((cause) => {
        if (active) setError(errorText(cause));
      });
    return () => {
      active = false;
    };
  }, []);

  const projectName = (id: string | null) =>
    (id ? entries.find((entry) => entry.id === id)?.name : null) ?? t('auto.f0603079', '随聊');

  // 按项目归类；项目顺序沿用列表顺序（归档时间倒序）。
  const groups = useMemo<Group[]>(() => {
    const keyword = query.trim().toLowerCase();
    const filtered = (sessions ?? []).filter(
      (session) =>
        (projectFilter === allProjects ||
          (session.projectId ?? generalProject) === projectFilter) &&
        (!keyword || session.title.toLowerCase().includes(keyword)),
    );
    const byProject = new Map<string, Group>();
    for (const session of filtered) {
      const id = session.projectId ?? null;
      const key = id ?? '';
      const group = byProject.get(key);
      if (group) group.sessions.push(session);
      else byProject.set(key, { id, name: projectName(id), sessions: [session] });
    }
    return [...byProject.values()];
    // projectName 依赖 entries，随目录变化重算。
  }, [sessions, query, projectFilter, entries]);

  const change = async (id: string, remove: boolean) => {
    if (busy || !window.tiAgent) return;
    setBusy(true);
    try {
      if (remove) {
        await window.tiAgent.session.remove(id);
        useSessions.getState().forgetSession(id);
      } else await updateSession(id, { archived: false });
      await reload();
      await refreshSessionLists();
      setConfirm(null);
    } catch (cause) {
      showToast({
        variant: 'error',
        title: remove ? errorTitle.delete : errorTitle.restore,
        description: errorText(cause),
      });
    } finally {
      setBusy(false);
    }
  };

  const removeAll = async () => {
    if (busy || !window.tiAgent || !sessions?.length) return;
    setBusy(true);
    try {
      // 逐条永久删除：主进程拒绝未归档会话，这里的数据本就全部已归档。
      for (const session of sessions) {
        await window.tiAgent.session.remove(session.id);
        useSessions.getState().forgetSession(session.id);
      }
      await reload();
      await refreshSessionLists();
      setConfirm(null);
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.delete, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  const projectOptions = (sessions ?? []).reduce<Array<{ id: string; name: string }>>(
    (options, session) => {
      const id = session.projectId ?? generalProject;
      if (!options.some((option) => option.id === id))
        options.push({ id, name: projectName(session.projectId ?? null) });
      return options;
    },
    [],
  );

  return (
    <div className="grid gap-10">
      <SectionHeader title={t('auto.82395d42', '已归档')} />
      {!window.tiAgent ? (
        <p className="text-13 text-ink-3">{t('auto.7d2321b0', '已归档对话管理仅在桌面端可用。')}</p>
      ) : (
        <>
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-52 flex-1">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-3"
                />
                <Input
                  aria-label={t('auto.f2695e75', '搜索已归档对话')}
                  className="pl-8"
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t('auto.f2695e75', '搜索已归档对话')}
                  value={query}
                />
              </div>
              <Select onValueChange={setProjectFilter} value={projectFilter}>
                <SelectTrigger aria-label={t('auto.60c73cdc', '按项目筛选')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={allProjects}>{t('auto.e3040dfd', '全部项目')}</SelectItem>
                  {projectOptions.map((option) => (
                    <SelectItem key={option.id} value={option.id}>
                      {option.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                disabled={busy || !sessions?.length}
                onClick={() => setConfirm(confirm?.kind === 'all' ? null : { kind: 'all' })}
                size="sm"
                variant="ghost"
              >
                <Trash2 />
                {t('auto.9b2ccbb4', '全部删除')}
              </Button>
            </div>
            <p className="text-xs text-ink-3">
              {t('auto.3b53a7a7', '恢复后重新出现在历史列表；永久删除无法撤销。共 {{0}} 条。', {
                0: sessions?.length ?? 0,
              })}
            </p>
            {confirm?.kind === 'all' && (
              <div className="flex flex-wrap items-center gap-2 rounded-card border border-line border-destructive/40 bg-red-tint p-3">
                <span className="text-xs">
                  {t('auto.fb5b7174', '永久删除全部 {{0}} 条已归档对话？此操作无法撤销。', {
                    0: sessions?.length ?? 0,
                  })}
                </span>
                <div className="ml-auto flex items-center gap-2">
                  <Button
                    disabled={busy}
                    onClick={() => void removeAll()}
                    size="sm"
                    variant="destructive"
                  >
                    {t('auto.36b01fb0', '确认全部删除')}
                  </Button>
                  <Button onClick={() => setConfirm(null)} size="sm" variant="ghost">
                    {t('auto.2cd0f3be', '取消')}
                  </Button>
                </div>
              </div>
            )}
            {error && (
              <p className="text-xs text-red" role="alert">
                {error}
              </p>
            )}
            {sessions !== null && sessions.length === 0 && (
              <SettingsGroup>
                <p className="py-3.5 text-13 text-ink-3">{t('auto.a0344a35', '没有已归档对话')}</p>
              </SettingsGroup>
            )}
            {sessions !== null && sessions.length > 0 && groups.length === 0 && (
              <SettingsGroup>
                <p className="py-3.5 text-13 text-ink-3">
                  {t('auto.8fbc02c7', '没有匹配的已归档对话')}
                </p>
              </SettingsGroup>
            )}
          </div>
          <div className="grid gap-8">
            {groups.map((group) => (
              <SettingsGroup
                key={group.id ?? 'general'}
                title={
                  <span className="flex items-center gap-2">
                    <Folder aria-hidden="true" className="size-4 shrink-0 text-ink-3" />
                    <span className="truncate">{group.name}</span>
                    <span className="shrink-0 text-xs font-normal text-ink-3">
                      {t('auto.d4319e66', '{{0}} 条', { 0: group.sessions.length })}
                    </span>
                  </span>
                }
              >
                <ul className="grid">
                  {group.sessions.map((session) => (
                    <li
                      className="flex items-center justify-between gap-3 border-b py-3 last:border-0"
                      key={session.id}
                    >
                      <div className="grid min-w-0 gap-0.5">
                        <span className="truncate text-13" title={session.title}>
                          {session.title || t('auto.ea4b29f5', '新对话')}
                        </span>
                        <span className="text-xs text-ink-3">
                          {new Date(session.updatedAt).toLocaleString('zh-CN')}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {confirm?.kind === 'one' && confirm.id === session.id ? (
                          <>
                            <Button
                              disabled={busy}
                              onClick={() => void change(session.id, true)}
                              size="sm"
                              variant="destructive"
                            >
                              {t('auto.1df81484', '确认永久删除')}
                            </Button>
                            <Button onClick={() => setConfirm(null)} size="sm" variant="ghost">
                              {t('auto.2cd0f3be', '取消')}
                            </Button>
                          </>
                        ) : (
                          <>
                            <Button
                              aria-label={t('auto.63e2577d', '查看 {{0}}', { 0: session.title })}
                              onClick={() =>
                                useNavigationStore
                                  .getState()
                                  .openChat(session.id, session.projectId ?? null)
                              }
                              size="icon-sm"
                              title={t('auto.0ca06fc3', '查看对话')}
                              variant="ghost"
                            >
                              <Eye />
                            </Button>
                            <Button
                              disabled={busy}
                              onClick={() => void change(session.id, false)}
                              size="sm"
                              variant="secondary"
                            >
                              {t('auto.e0534b8a', '恢复')}
                            </Button>
                            <Button
                              aria-label={t('auto.4b9cb829', '永久删除 {{0}}', {
                                0: session.title,
                              })}
                              disabled={busy}
                              onClick={() => setConfirm({ kind: 'one', id: session.id })}
                              size="icon-sm"
                              title={t('auto.4e01a4d2', '永久删除')}
                              variant="ghost"
                            >
                              <Trash2 />
                            </Button>
                          </>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </SettingsGroup>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
