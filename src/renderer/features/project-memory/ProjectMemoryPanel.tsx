import { useCallback, useEffect, useState } from 'react';
import { Save, ShieldCheck } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Textarea } from '../../components/ui/textarea';
import { t } from '../../app/i18n';
import { errorTitle, showToast } from '../../app/toasts';
import { errorText } from '../../workspace/store';
import { ProjectMemoryView } from './ProjectMemoryView';
import type { ProjectMemoryApi, ProjectMemorySnapshot } from '../../../shared/project-memory';

export type {
  KnowledgeReviewDue,
  MemorySuggestion,
  ProjectMemoryApi,
  ProjectMemorySnapshot,
} from '../../../shared/project-memory';

export function projectMemoryApi(): ProjectMemoryApi | null {
  return window.tiAgent?.projectMemory ?? null;
}

/** 项目记忆面板：读、改、存，外加会话扫描给出的建议。 */
export function ProjectMemoryPanel({ projectId }: { projectId: string | null }) {
  const [snapshot, setSnapshot] = useState<ProjectMemorySnapshot | null>(null);
  const [memory, setMemory] = useState('');
  const [knowledge, setKnowledge] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const api = projectMemoryApi();
    if (!api || !projectId) {
      setSnapshot(null);
      return;
    }
    try {
      const next = await api.read(projectId);
      setSnapshot(next);
      setMemory(next.memory);
      setKnowledge(next.knowledge.content);
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, [projectId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // 知识过期时主进程推一条提醒过来：面板据此把「需要复核」亮出来。
  useEffect(() => {
    const api = projectMemoryApi();
    if (!api) return;
    return api.onReviewDue((due) => {
      if (due.projectId === projectId) void refresh();
    });
  }, [projectId, refresh]);

  const run = async (
    action: (api: ProjectMemoryApi, id: string) => Promise<ProjectMemorySnapshot>,
    title = t('projectMemory.saved', '已保存'),
  ) => {
    const api = projectMemoryApi();
    if (!api || !projectId || busy) return;
    setBusy(true);
    try {
      const next = await action(api, projectId);
      setSnapshot(next);
      setMemory(next.memory);
      setKnowledge(next.knowledge.content);
      setError(null);
      showToast({ variant: 'success', title });
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  if (!projectId)
    return (
      <div className="grid gap-10">
        <header className="grid gap-1.5">
          <h1 className="text-xl font-semibold tracking-tight text-ink">
            {t('projectMemory.title', '项目记忆')}
          </h1>
        </header>
        <p className="text-13 text-ink-3">
          {t('projectMemory.noProject', '先选一个项目，再看它的记忆。')}
        </p>
      </div>
    );

  return (
    <div className="grid gap-10">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="grid gap-1.5">
          <h1 className="text-xl font-semibold tracking-tight text-ink">
            {t('projectMemory.title', '项目记忆')}
          </h1>
          <p className="text-13 leading-relaxed text-ink-3">
            {t(
              'projectMemory.description',
              '每个项目一份：模型记下的结论、你补充的事实，都留在这里。',
            )}
          </p>
        </div>
        {snapshot ? (
          <span className="max-w-full truncate text-2xs text-ink-3" title={snapshot.paths.memory}>
            {t('projectMemory.filePath', '文件：{{0}}', { 0: snapshot.paths.memory })}
          </span>
        ) : null}
      </header>

      {error ? (
        <p className="text-xs text-red" role="alert">
          {error}
        </p>
      ) : null}

      <section className="grid gap-2">
        <div className="grid gap-1">
          <h2 className="text-13 font-semibold text-ink-2">
            {t('projectMemory.memorySection', '记忆正文')}
          </h2>
          <p className="text-13 leading-relaxed text-ink-3">
            {t('projectMemory.memoryHint', '模型查清的事实会追加到这里；你也可以直接改。')}
          </p>
        </div>
        <div className="grid gap-2 rounded-card bg-inset px-4 py-3">
          <Textarea
            className="min-h-40 font-mono text-xs"
            onChange={(event) => setMemory(event.target.value)}
            placeholder={t('projectMemory.memoryPlaceholder', '记忆还是空的：查清了事实就记一条。')}
            value={memory}
          />
          <div className="flex justify-end">
            <Button
              disabled={busy}
              onClick={() => void run((api, id) => api.saveMemory(id, memory))}
              size="sm"
            >
              <Save />
              {t('projectMemory.save', '保存')}
            </Button>
          </div>
        </div>
      </section>

      <section className="grid gap-2">
        <div className="grid gap-1">
          <h2 className="text-13 font-semibold text-ink-2">
            {t('projectMemory.lessonsSection', '决策与教训')}
          </h2>
          <p className="text-13 leading-relaxed text-ink-3">
            {t('projectMemory.lessonsHint', '从记忆里归纳出的结论：下次照着做。')}
          </p>
        </div>
        <div className="rounded-card bg-inset px-4 py-3">
          {snapshot?.lessons.length ? (
            <ul className="grid gap-1.5">
              {snapshot.lessons.map((lesson, index) => (
                <li className="text-13 leading-relaxed text-ink" key={index}>
                  {lesson}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-13 text-ink-3">
              {t('projectMemory.lessonsEmpty', '还没有决策与教训。')}
            </p>
          )}
        </div>
      </section>

      <section className="grid gap-2">
        <div className="grid gap-1">
          <h2 className="text-13 font-semibold text-ink-2">
            {t('projectMemory.knowledgeSection', '项目知识')}
          </h2>
          <p className="text-13 leading-relaxed text-ink-3">
            {t(
              'projectMemory.knowledgeHint',
              '项目结构、常用命令、你的偏好 —— 这些会过时，所以要定期核验。',
            )}
          </p>
        </div>
        <div className="grid gap-2 rounded-card bg-inset px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-2xs text-ink-3">
              {snapshot?.knowledge.verifiedAt
                ? t('projectMemory.lastVerified', '最近核验：{{0}}', {
                    0: snapshot.knowledge.verifiedAt,
                  })
                : t('projectMemory.neverVerified', '从未核验')}
            </span>
            {snapshot?.knowledge.needsReview ? (
              <span className="rounded-chip bg-surface px-2 py-0.5 text-2xs text-red">
                {t('projectMemory.needsReview', '需要复核')}
              </span>
            ) : null}
          </div>
          {snapshot?.knowledge.needsReview ? (
            <p className="text-xs leading-relaxed text-ink-3">
              {t(
                'projectMemory.reviewHint',
                '超过 7 天没核验：让 Agent 用 project_knowledge_verify 复核一次。',
              )}
            </p>
          ) : null}
          <Textarea
            className="min-h-32 font-mono text-xs"
            onChange={(event) => setKnowledge(event.target.value)}
            placeholder={t('projectMemory.knowledgePlaceholder', '记下项目结构、常用命令与偏好。')}
            value={knowledge}
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              disabled={busy}
              onClick={() => void run((api, id) => api.saveKnowledge(id, knowledge))}
              size="sm"
              variant="secondary"
            >
              <Save />
              {t('projectMemory.save', '保存')}
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                void run(
                  (api, id) => api.verifyKnowledge(id),
                  t('projectMemory.verified', '已标记为已核验'),
                )
              }
              size="sm"
            >
              <ShieldCheck />
              {t('projectMemory.verifyNow', '标记已核验')}
            </Button>
          </div>
        </div>
      </section>

      <ProjectMemoryView
        api={projectMemoryApi()}
        onChanged={(next) => {
          setSnapshot(next);
          setMemory(next.memory);
          setKnowledge(next.knowledge.content);
        }}
        projectId={projectId}
        suggestions={snapshot?.suggestions ?? []}
      />
    </div>
  );
}
