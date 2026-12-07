import { useState } from 'react';
import { Check, RefreshCw, X } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { t } from '../../app/i18n';
import { errorTitle, showToast } from '../../app/toasts';
import { errorText } from '../../workspace/store';
import type {
  MemorySuggestion,
  ProjectMemoryApi,
  ProjectMemorySnapshot,
} from './ProjectMemoryPanel';

/** 会话扫描建议：扫出来的建议逐条采纳（写进记忆）或忽略。 */
export function ProjectMemoryView({
  api,
  onChanged,
  projectId,
  suggestions,
}: {
  api: ProjectMemoryApi | null;
  onChanged: (snapshot: ProjectMemorySnapshot) => void;
  projectId: string;
  suggestions: MemorySuggestion[];
}) {
  const [busy, setBusy] = useState(false);

  const run = async (
    action: (client: ProjectMemoryApi, id: string) => Promise<ProjectMemorySnapshot>,
    title = errorTitle.save,
  ) => {
    if (!api || !projectId || busy) return;
    setBusy(true);
    try {
      onChanged(await action(api, projectId));
    } catch (cause) {
      showToast({ variant: 'error', title, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="grid gap-2">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="grid gap-1">
          <h2 className="text-13 font-semibold text-ink-2">
            {t('projectMemory.suggestionsSection', '会话建议')}
          </h2>
          <p className="text-13 leading-relaxed text-ink-3">
            {t(
              'projectMemory.suggestionsHint',
              '扫描这个项目的会话历史，找出反复出现的命令、报错与提问。',
            )}
          </p>
        </div>
        <Button
          disabled={busy}
          onClick={() =>
            void run((client, id) => client.scan(id), t('projectMemory.scanFailed', '扫描失败'))
          }
          size="sm"
          variant="secondary"
        >
          <RefreshCw />
          {busy ? t('projectMemory.scanning', '正在扫描…') : t('projectMemory.scan', '扫描会话')}
        </Button>
      </div>

      <div className="grid gap-2 rounded-card bg-inset px-4 py-3">
        <p className="text-2xs leading-relaxed text-ink-3">
          {t(
            'projectMemory.rules',
            '规则：同一命令出现 2 次以上、同一报错 2 次以上、同一提问 2 次以上、标题里的高频词、对话里写下的待办。',
          )}
        </p>
        {suggestions.length ? (
          <ul className="grid gap-2">
            {suggestions.map((suggestion) => (
              <li className="grid gap-1" key={suggestion.id}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 text-13 leading-relaxed text-ink">
                    {suggestion.text}
                  </span>
                  {suggestion.status === 'pending' ? (
                    <>
                      <Button
                        disabled={busy}
                        onClick={() =>
                          void run((client, id) => client.applySuggestion(id, suggestion.id))
                        }
                        size="sm"
                        variant="secondary"
                      >
                        <Check />
                        {t('projectMemory.adopt', '采纳')}
                      </Button>
                      <Button
                        disabled={busy}
                        onClick={() =>
                          void run((client, id) => client.ignoreSuggestion(id, suggestion.id))
                        }
                        size="sm"
                        variant="ghost"
                      >
                        <X />
                        {t('projectMemory.ignore', '忽略')}
                      </Button>
                    </>
                  ) : (
                    <span className="text-2xs text-ink-3">
                      {suggestion.status === 'applied'
                        ? t('projectMemory.applied', '已采纳')
                        : t('projectMemory.ignored', '已忽略')}
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-13 text-ink-3">{t('projectMemory.scanEmpty', '没有扫出建议。')}</p>
        )}
      </div>
    </section>
  );
}
