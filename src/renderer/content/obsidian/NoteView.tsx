// 笔记面板：阅读态（Properties / Callout / 双链）与编辑态（CodeMirror Markdown 编辑器）。
import { useCallback, useEffect, useMemo, useState, type ComponentProps } from 'react';
import { Dialog } from 'radix-ui';
import { LoaderCircle, MessageSquare, Pencil, Save, Send } from 'lucide-react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Button } from '../../components/ui/button';
import { MarkdownEditor } from '../note/MarkdownEditor';
import { useWorkbenchLayout } from '../../workbench/layout-store';
import { walkGroups } from '../../workbench/layout-schema';
import { useSessions } from '../../sessions/store';
import { vaultApi } from '../../workbench/registry';
import { errorTitle, showToast } from '../../app/toasts';
import { errorText } from '../../workspace/store';
import { dialogOverlay, dialogPanel } from '../../components/ui/motion';
import { cn } from '../../lib/utils';
import { t } from '../../app/i18n';
import { remarkObsidian, splitFrontmatter, WIKI_LINK_SCHEME } from './obsidian-remark';
import { ExcalidrawView } from '../excalidraw/ExcalidrawView';

/** remark 插件的类型从 react-markdown 的 props 里取：unified 的类型不在仓库根的依赖里。 */
type MarkdownPlugin = NonNullable<ComponentProps<typeof ReactMarkdown>['remarkPlugins']>[number];

/** 当前焦点组活动标签里的会话；没有会话标签时为 null。 */
function useCurrentSessionId(): string | null {
  return useWorkbenchLayout((state) => {
    const group = walkGroups(state.root).find((node) => node.id === state.focus);
    const active = group?.active;
    return active?.startsWith('chat:') ? active.slice('chat:'.length) : null;
  });
}

/** 笔记面板：右侧显示当前笔记。 */
export function NoteView({
  path,
  onOpenLink,
}: {
  path: string | null;
  onOpenLink: (target: string) => void;
}) {
  const [text, setText] = useState('');
  const [saved, setSaved] = useState('');
  const [mode, setMode] = useState<'read' | 'edit'>('read');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const sessionId = useCurrentSessionId();
  const lists = useSessions((state) => state.lists);
  const recent = useMemo(
    () =>
      Object.values(lists)
        .flat()
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
        .slice(0, 20),
    [lists],
  );

  useEffect(() => {
    if (!path) {
      setText('');
      setSaved('');
      setError(null);
      return;
    }
    const api = vaultApi();
    if (!api) {
      setError(t('vault.notWired', 'Vault 能力尚未接入'));
      return;
    }
    let active = true;
    setLoading(true);
    void api
      .read(path)
      .then(
        (value) => {
          if (!active) return;
          setText(value);
          setSaved(value);
          setError(null);
        },
        (cause) => {
          if (active) setError(errorText(cause));
        },
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [path]);

  const save = useCallback(async () => {
    const api = vaultApi();
    if (!api || !path) return;
    try {
      await api.write(path, text);
      setSaved(text);
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    }
  }, [path, text]);

  /** 把笔记（或选中的片段）交给会话里的 Agent。 */
  const send = useCallback(
    async (target: string) => {
      const selection = window.getSelection()?.toString().trim() ?? '';
      // 整篇笔记可能上兆：只送前面一段，别把这一轮的上下文挤爆。
      // shortcut: 20000 字符，用户要全文时自己在对话里说。
      const payload = (selection || text).slice(0, 20_000);
      try {
        await window.tiAgent?.session.ask(target, {
          text: t('vault.handToAgentPrompt', '请阅读这篇笔记并处理：\n\n{{0}}', { 0: payload }),
          attachments: [],
          context: [],
          comments: [],
        });
        showToast({ variant: 'success', title: t('vault.sentToAgent', '已交给 Agent') });
      } catch (cause) {
        showToast({ variant: 'error', title: errorTitle.send, description: errorText(cause) });
      }
    },
    [text],
  );

  const { properties, body } = useMemo(() => splitFrontmatter(text), [text]);
  const dirty = text !== saved;

  if (!path)
    return (
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center p-6 text-13 text-ink-3">
        {t('vault.pickNote', '从左边选一篇笔记')}
      </div>
    );

  if (path.toLowerCase().endsWith('.excalidraw')) {
    const saveCanvas = async (value: string) => {
      const api = vaultApi();
      if (!api) throw new Error(t('vault.notWired', 'Vault 能力尚未接入'));
      try {
        await api.write(path, value);
        setSaved(value);
        showToast({ variant: 'success', title: t('excalidraw.saved', '画布已保存') });
      } catch (cause) {
        showToast({
          variant: 'error',
          title: errorTitle.save,
          description: errorText(cause),
        });
        throw cause;
      }
    };
    if (loading)
      return (
        <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center p-6 text-13 text-ink-3">
          <LoaderCircle className="size-4 animate-spin" />
          <span className="ml-2">{t('vault.opening', '正在打开…')}</span>
        </div>
      );
    return (
      <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {error && (
          <p role="alert" className="shrink-0 border-b border-line px-4 py-2 text-xs text-red">
            {error}
          </p>
        )}
        <ExcalidrawView filename={path} text={text} onSave={(value) => saveCanvas(value)} />
      </section>
    );
  }

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="min-w-0 flex-1 truncate text-13 text-ink-2" title={path}>
          {path}
        </span>
        <Button
          size="sm"
          variant={mode === 'read' ? 'secondary' : 'ghost'}
          onClick={() => setMode('read')}
        >
          {t('vault.read', '阅读')}
        </Button>
        <Button
          size="sm"
          variant={mode === 'edit' ? 'secondary' : 'ghost'}
          onClick={() => setMode('edit')}
        >
          <Pencil />
          {t('vault.edit', '编辑')}
        </Button>
        {mode === 'edit' && (
          <Button size="sm" variant="ghost" onClick={() => void save()} disabled={!dirty}>
            <Save />
            {t('vault.save', '保存')}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => (sessionId ? void send(sessionId) : setPickerOpen(true))}
        >
          <Send />
          {t('vault.handToAgent', '交给 Agent')}
        </Button>
      </header>
      {error && (
        <p role="alert" className="shrink-0 border-b border-line px-4 py-2 text-xs text-red">
          {error}
        </p>
      )}
      {mode === 'edit' ? (
        <MarkdownEditor
          key={path}
          value={text}
          filename={path.split('/').pop()}
          editorStateKey={`vault:${path}`}
          scroll={0}
          onChange={setText}
          onSave={() => void save()}
          onScroll={() => {}}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto px-6 py-4 text-13 leading-relaxed">
          {loading ? (
            <p className="flex items-center gap-2 text-ink-3">
              <LoaderCircle className="size-4 animate-spin" />
              {t('vault.opening', '正在打开…')}
            </p>
          ) : (
            <>
              {properties.length > 0 && (
                <dl className="obs-properties">
                  {properties.map((property) => (
                    <div key={property.key} className="obs-property">
                      <dt className="obs-property-key">{property.key}</dt>
                      <dd className="obs-property-value">{property.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              <div className="obs-note [&_h1]:mb-4 [&_h1]:text-2xl [&_h2]:my-4 [&_h2]:text-xl [&_h3]:my-3 [&_p]:my-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 [&_pre]:overflow-auto [&_pre]:rounded-card [&_pre]:bg-code [&_pre]:p-4 [&_pre]:text-(--syntax-fg) [&_:not(pre)>code]:rounded [&_:not(pre)>code]:bg-code [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:text-(--syntax-operator) [&_table]:border-collapse [&_td]:border [&_td]:p-2 [&_th]:border [&_th]:p-2">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm, remarkObsidian as unknown as MarkdownPlugin]}
                  urlTransform={(url) =>
                    url.startsWith(WIKI_LINK_SCHEME) ? url : defaultUrlTransform(url)
                  }
                  components={{
                    a: ({ href, children }) =>
                      href?.startsWith(WIKI_LINK_SCHEME) ? (
                        <button
                          type="button"
                          className="obs-wikilink"
                          onClick={() =>
                            onOpenLink(decodeURIComponent(href.slice(WIKI_LINK_SCHEME.length)))
                          }
                        >
                          {children}
                        </button>
                      ) : (
                        <a
                          className="text-ink underline"
                          href={href}
                          onClick={(event) => {
                            event.preventDefault();
                            if (href)
                              void window.tiAgent?.workspace
                                .openExternalLink(href)
                                .catch((cause: unknown) =>
                                  showToast({
                                    variant: 'error',
                                    title: errorTitle.open,
                                    description: errorText(cause),
                                  }),
                                );
                          }}
                        >
                          {children}
                        </a>
                      ),
                  }}
                >
                  {body}
                </ReactMarkdown>
              </div>
            </>
          )}
        </div>
      )}
      <Dialog.Root onOpenChange={setPickerOpen} open={pickerOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className={dialogOverlay} />
          <Dialog.Content className={cn(dialogPanel, 'max-w-md')}>
            <Dialog.Title className="text-base font-semibold">
              {t('vault.pickSession', '选择会话')}
            </Dialog.Title>
            <Dialog.Description className="mt-2 text-xs text-ink-3">
              {t('vault.pickSessionHint', '把笔记交给哪个会话的 Agent')}
            </Dialog.Description>
            <div className="mt-3 max-h-72 overflow-auto">
              {recent.length === 0 ? (
                <p className="text-13 text-ink-3">{t('vault.noSessions', '还没有会话')}</p>
              ) : (
                recent.map((session) => (
                  <button
                    key={session.id}
                    type="button"
                    className="flex w-full items-center gap-2 rounded-control px-2 py-1.5 text-left text-13 hover:bg-hover"
                    onClick={() => {
                      setPickerOpen(false);
                      void send(session.id);
                    }}
                  >
                    <MessageSquare className="size-3.5 shrink-0 text-ink-3" />
                    <span className="truncate">
                      {session.title || t('vault.untitled', '新对话')}
                    </span>
                  </button>
                ))
              )}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  );
}
