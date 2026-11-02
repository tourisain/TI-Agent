import { useEffect, useState } from 'react';
import { Dialog } from 'radix-ui';
import { LoaderCircle, RefreshCw } from 'lucide-react';
import type {
  MigrationCategory,
  MigrationResult,
  MigrationSourceView,
} from '../../../../shared/api';
import { Button } from '../../../components/ui/button';
import { dialogOverlay, dialogPanel } from '../../../components/ui/motion';
import { errorText } from '../../../workspace/store';
import { cn } from '@/lib/utils';
import { t } from '../../../app/i18n';

/** 惰性求值：模块级常量在导入时定型，那时语言包还没从主进程加载。 */
const categoryLabels = (): Record<MigrationCategory, string> => ({
  instruction: t('auto.bd7724ff', '全局指令'),
  skills: t('auto.99aea2f9', '技能'),
  mcp: t('auto.a203f86c', 'MCP 服务器'),
  sessions: t('auto.9ec4b723', '会话历史'),
});

const categoryOrder: MigrationCategory[] = ['instruction', 'skills', 'mcp', 'sessions'];

const allCategories = () => new Set<MigrationCategory>(categoryOrder);

/**
 * 从其它 agent 迁移：只读扫描出各来源能迁什么，勾选后执行。
 * 扫描阶段不读会话正文，只有真正迁移时才解析文件。
 */
export function MigrationDialog({ onClose }: { onClose: () => void }) {
  const [sources, setSources] = useState<MigrationSourceView[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [categories, setCategories] = useState<Set<MigrationCategory>>(allCategories());
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<MigrationResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const scan = () => {
    setScanning(true);
    setError(null);
    void window.tiAgent?.capability
      .scanMigrationSources()
      .then((list) => {
        setSources(list);
        setScanning(false);
      })
      .catch((cause) => {
        setError(errorText(cause));
        setScanning(false);
      });
  };

  useEffect(scan, []);

  const run = async () => {
    const tiAgent = window.tiAgent;
    if (!tiAgent || busy || selected.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      setResults(
        await tiAgent.capability.runMigration({
          sources: [...selected],
          categories: [...categories],
        }),
      );
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  const toggleSource = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleCategory = (category: MigrationCategory) => {
    setCategories((current) => {
      const next = new Set(current);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  };

  return (
    <Dialog.Root onOpenChange={(open) => !open && onClose()} open>
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlay} />
        <Dialog.Content className={cn(dialogPanel, 'max-h-[85vh] max-w-lg overflow-y-auto')}>
          <Dialog.Title className="text-base font-semibold">
            {t('auto.c13122fa', '从其它 Agent 迁移')}
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-xs leading-relaxed text-ink-3">
            {t(
              'auto.3b761d67',
              '把本机其它 agent 软件的全局指令、技能、MCP 配置与会话历史导入 TI Agent。 同名内容一律跳过，不覆盖已有配置；会话历史会转成 Markdown 文档放进资料页。',
            )}
          </Dialog.Description>

          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex flex-wrap items-center gap-3">
              {categoryOrder.map((category) => (
                <label className="flex items-center gap-1.5 text-13" key={category}>
                  <input
                    checked={categories.has(category)}
                    className="size-3 accent-[var(--ink-2)]"
                    disabled={busy}
                    onChange={() => toggleCategory(category)}
                    type="checkbox"
                  />
                  {categoryLabels()[category]}
                </label>
              ))}
            </div>
            <Button
              className="ml-auto"
              disabled={scanning || busy}
              onClick={scan}
              size="sm"
              type="button"
              variant="ghost"
            >
              {scanning ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <RefreshCw className="size-4" />
              )}
              {t('auto.daf5103f', '重新扫描')}
            </Button>
          </div>

          {scanning && !sources && (
            <p className="mt-4 flex items-center gap-2 py-3.5 text-xs text-ink-3" role="status">
              <LoaderCircle className="size-4 animate-spin" />
              {t('auto.80f53184', '正在扫描本机已装的 agent…')}
            </p>
          )}

          {sources && (
            <ul className="mt-3 flex flex-col gap-2">
              {sources.map((source) => {
                const counts = categoryOrder.map((category) => source.assets[category].length);
                const total = counts.reduce((sum, count) => sum + count, 0);
                return (
                  <li
                    className={cn(
                      'rounded-card border px-3 py-2.5',
                      selected.has(source.id) && 'border-ink-3/40',
                    )}
                    key={source.id}
                  >
                    <label className="flex items-start gap-2.5">
                      <input
                        checked={selected.has(source.id)}
                        className="mt-0.5 size-3 accent-[var(--ink-2)]"
                        disabled={busy || total === 0}
                        onChange={() => toggleSource(source.id)}
                        type="checkbox"
                      />
                      <span className="grid flex-1 gap-0.5">
                        <span className="text-13 font-medium">{source.label}</span>
                        <span className="text-xs text-ink-3">
                          {total === 0
                            ? (source.note ?? t('auto.9dc14370', '未检测到可迁移的内容'))
                            : categoryOrder
                                .map(
                                  (category, index) =>
                                    `${categoryLabels()[category]} ${counts[index]}`,
                                )
                                .join(' · ')}
                        </span>
                        {source.note && total > 0 && (
                          <span className="text-xs text-ink-3">{source.note}</span>
                        )}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}

          {results && (
            <div className="mt-4 grid gap-1.5">
              <h3 className="text-13 font-semibold text-ink-2">{t('auto.40a75b17', '迁移结果')}</h3>
              {results.map((result) => (
                <div
                  className="text-xs leading-relaxed text-ink-3"
                  key={`${result.sourceId}-${result.category}`}
                >
                  <span className="text-ink-2">
                    {result.sourceLabel} · {categoryLabels()[result.category]}
                  </span>
                  {t('auto.f5fd683e', '：导入 {{0}}，跳过 {{1}}', {
                    0: result.imported,
                    1: result.skipped,
                  })}
                  {result.warnings.map((warning) => (
                    <span className="block" key={warning}>
                      {warning}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          )}

          {error && (
            <p className="mt-2 text-xs text-red" role="alert">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-4">
            <Button disabled={busy} onClick={onClose} type="button" variant="ghost">
              {t('auto.3fd47edc', '关闭')}
            </Button>
            <Button
              disabled={busy || selected.size === 0 || categories.size === 0}
              onClick={() => void run()}
              size="sm"
            >
              {busy ? <LoaderCircle className="size-4 animate-spin" /> : null}
              {t('auto.9440e06b', '开始迁移')}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
