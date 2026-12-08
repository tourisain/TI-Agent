import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import hljs from 'highlight.js/lib/common';
import { LoaderCircle } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { videoMimeOf } from '../../../shared/files';

/**
 * Markdown 渲染的体积闸门（按字符数算，够用且不必在渲染层算字节）。
 *
 * 纯文本预览走 CodeViewer，1 MB 也不卡；但 ReactMarkdown + remark-gfm 在同样体量上
 * 会把渲染进程撑到无响应 —— 所以 Markdown 单独设一道远低于文本上限的闸。
 * 超了不降级成「什么都不显示」，而是回落到纯文本，内容照旧能看。
 */
const MARKDOWN_RENDER_MAX_CHARS = 200 * 1024;
import remarkGfm from 'remark-gfm';
import { Button } from '../../components/ui/button';
import { useRootFontSize } from '../../lib/root-font-size';
import { sanitizeHtml } from '../../lib/sanitize-html';
import { errorTitle, showToast } from '../../app/toasts';
import { errorText } from '../../workspace/store';
import type { TabId } from '../../../shared/layout';
import { CodeViewer } from './CodeViewer';
import { useContentLoader, type LoadedDocument } from './loader';
import { ExcalidrawView } from '../excalidraw/ExcalidrawView';
import { OfficeExportBanner, OfficePromptCard } from './OfficePrompt';
import { parsePreviewTabId } from './tab-id';
import { t } from '../../app/i18n';

const PdfReader = lazy(() =>
  import('./PdfReader').then((module) => ({ default: module.PdfReader })),
);
const DocxPreview = lazy(() =>
  import('./DocxPreview').then((module) => ({ default: module.DocxPreview })),
);
const SheetPreview = lazy(() =>
  import('./SheetPreview').then((module) => ({ default: module.SheetPreview })),
);

/** 分流决策（纯函数）：按 DocumentContent.format 分流到各预览器。
 *  预览里的文本都是只读的（远端、资料）：本地文本文件走 note: 编辑标签，不进这里。 */
export type PreviewBranch =
  | 'html'
  | 'pdf'
  | 'image'
  | 'video'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'excalidraw'
  | 'markdown'
  | 'text'
  | 'binary';

export function previewBranchOf(doc: LoadedDocument): PreviewBranch {
  const { format } = doc.content;
  if (
    format === 'html' ||
    format === 'pdf' ||
    format === 'image' ||
    format === 'video' ||
    format === 'docx' ||
    format === 'xlsx' ||
    format === 'pptx' ||
    format === 'excalidraw' ||
    format === 'markdown' ||
    format === 'binary'
  )
    return format;
  return 'text';
}

/* 阅读位置按 标签+组 在会话内记忆，切换标签不丢。 */
const scrollMemory = new Map<string, number>();

/** 文件预览标签内容：按 DocumentContent.format 分流到各预览器。文档加载经注入的
 *  ContentLoader，本域不感知条目树与读取 IPC。 */
/** 标题锚点：内部锚点（# 小节）要能跳，标题就得有 id。 */
function headingId(children: ReactNode): string {
  const text = Array.isArray(children) ? children.join('') : String(children ?? '');
  return text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '');
}

export function PreviewTab({ tabId, groupId }: { tabId: TabId; groupId: string }) {
  const loader = useContentLoader();
  const [doc, setDoc] = useState<LoadedDocument | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const scrollContainer = useRef<HTMLDivElement>(null);
  // HTML 预览的缩放：ctrl+滚轮（触控板捏合同理）。
  const [zoom, setZoom] = useState(1);
  const frameRef = useRef<HTMLIFrameElement | null>(null);

  // 缩放要作用到内层文档上：外框缩放只是把画面裁掉，读起来更糟。
  useEffect(() => {
    const inner = frameRef.current?.contentDocument;
    if (inner?.documentElement) inner.documentElement.style.zoom = String(zoom);
  }, [zoom]);
  const docRef = useRef<LoadedDocument | null>(null);
  docRef.current = doc;
  /** 上次因聚焦重读的时刻：切窗口、弹框回来都会触发 focus，短时间内只读一次。 */
  const lastFocusLoad = useRef(0);
  const scrollKey = `${tabId}:${groupId}`;
  const scroll = scrollMemory.get(scrollKey) ?? 0;
  const onScroll = (top: number) => scrollMemory.set(scrollKey, top);
  // 标签关掉就把阅读位置丢掉：这个 Map 只增不减，开过的标签多了就一直占着。
  useEffect(
    () => () => {
      scrollMemory.delete(scrollKey);
    },
    [scrollKey],
  );

  const load = () => {
    // 首次加载失败用占位错误（带重试）；已加载后的重读失败走浮窗，不打断当前内容。
    const initial = docRef.current === null;
    void loader.loadDocument(tabId).then(
      (result) => {
        setDoc(result);
        setError(null);
      },
      (cause) => {
        if (initial) setError(errorText(cause));
        else
          showToast({
            variant: 'error',
            title: errorTitle.refresh,
            description: errorText(cause),
            action: { label: t('auto.b8784c8d', '重试'), onClick: () => load() },
          });
      },
    );
  };

  useEffect(() => {
    if (!parsePreviewTabId(tabId)) return;
    load();
    // 本地磁盘文件可能被外部编辑：窗口聚焦时强制重读（只读预览无草稿，直接重读）。
    const onFocus = () => {
      if (!docRef.current?.watchesDisk) return;
      // 聚焦常成对出现（切回窗口、关掉文件对话框）：1.5 秒内只重读一次，
      // 同一份文件不因为焦点来回而读好几遍。
      if (Date.now() - lastFocusLoad.current < 1500) return;
      lastFocusLoad.current = Date.now();
      load();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [tabId, loader]);

  const content = doc?.content;
  useEffect(() => {
    if (scrollContainer.current) scrollContainer.current.scrollTop = scroll;
  }, [content]);
  useEffect(() => {
    if (!content?.bytes) {
      setBlobUrl(null);
      return;
    }
    const url = URL.createObjectURL(
      // 视频的 MIME 由扩展名补上：主进程给不出时，没有 type 的 blob 是放不出来的。
      new Blob([new Uint8Array(content.bytes)], {
        type: content.mime ?? videoMimeOf(content.title) ?? '',
      }),
    );
    setBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [content?.bytes, content?.mime]);
  /* HTML 消毒基址：一律用空 base——绝对 http(s) 链接保留、相对地址剥除，
     避免把相对地址补到某个外域造成跨域请求泄露。
     iframe 固定为可视高度、无高度上报，内层文档自己滚（'auto'），阅读位置才记得住。 */
  const rootSize = useRootFontSize();
  const html = useMemo(
    () => (content?.format === 'html' ? sanitizeHtml(content.text, '', rootSize, 'auto') : ''),
    [content, rootSize],
  );

  if (!parsePreviewTabId(tabId))
    return (
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center p-6 text-13 text-ink-3">
        {t('auto.05a8c0a5', '无效的预览标签：{{0}}', { 0: tabId })}
      </div>
    );
  if (!doc || !content)
    return (
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center p-6 text-13 text-ink-3">
        {error ? (
          <div role="alert" className="min-w-0">
            <p className="break-words">{error}</p>
            <Button variant="ghost" onClick={() => load()}>
              {t('auto.b8784c8d', '重试')}
            </Button>
          </div>
        ) : (
          <>
            <LoaderCircle className="mr-2 size-4 animate-spin" />
            {t('auto.821ffb8c', '正在打开…')}
          </>
        )}
      </div>
    );

  const branch = previewBranchOf(doc);
  const exported = content.office?.export;
  const openLink = (url: string) => loader.openLink(url);
  const onOfficeRefresh = () => {
    load();
    loader.onExported?.(tabId);
  };

  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      aria-label={t('auto.0f0926ad', '文档：{{0}}', { 0: content.title })}
    >
      {/* 白底文档以圆角卡片呈现：暗色模式下避免白色大块与深色界面生硬相接。 */}
      {branch === 'html' && (
        <div
          className="relative min-h-0 flex-1 overflow-hidden rounded-card border border-line"
          onWheel={(event) => {
            // 捏合缩放：触控板的捏合在 Chromium 里就是 ctrl+滚轮。
            if (!event.ctrlKey) return;
            event.preventDefault();
            setZoom((current) =>
              Math.min(3, Math.max(0.5, current + (event.deltaY < 0 ? 0.1 : -0.1))),
            );
          }}
        >
          <iframe
            ref={frameRef}
            title={content.title}
            className="size-full border-0 bg-white"
            sandbox="allow-same-origin"
            referrerPolicy="no-referrer"
            srcDoc={html}
            onLoad={(event) => {
              const frame = event.currentTarget;
              const frameDoc = frame.contentDocument;
              if (!frameDoc) return;
              frame.contentWindow?.scrollTo(0, scroll);
              frameDoc.addEventListener('click', (e) => {
                const target = (e.target as Element).closest?.('a[href]');
                if (target) {
                  e.preventDefault();
                  openLink(target.getAttribute('href')!);
                }
              });
              frame.contentWindow?.addEventListener('scroll', () =>
                onScroll(frame.contentWindow?.scrollY ?? 0),
              );
            }}
          />
          {zoom !== 1 && (
            <button
              className="absolute bottom-2 right-2 rounded-control border border-line bg-surface px-2 py-1 text-11 text-ink-3"
              onClick={() => setZoom(1)}
              title={t('preview.zoomReset', '回到 100%')}
              type="button"
            >
              {Math.round(zoom * 100)}%
            </button>
          )}
        </div>
      )}
      {branch === 'pdf' &&
        (content.previewUrl ? (
          <Suspense
            fallback={
              <p className="p-4 text-13 text-ink-3">{t('auto.9179e8b2', '正在加载阅读器…')}</p>
            }
          >
            <PdfReader
              key={content.previewUrl}
              url={content.previewUrl}
              scroll={scroll}
              onScroll={onScroll}
            />
          </Suspense>
        ) : (
          <p className="p-4 text-13 text-ink-3">{t('auto.9cbeebf6', '正在准备预览…')}</p>
        ))}
      {branch === 'image' && (
        <div className="min-h-0 flex-1 overflow-auto p-4">
          {blobUrl && <img src={blobUrl} alt={content.title} className="max-w-full" />}
        </div>
      )}
      {branch === 'video' && (
        <div className="grid min-h-0 flex-1 place-items-center overflow-auto bg-black p-4">
          {blobUrl ? (
            <video className="max-h-full max-w-full" controls src={blobUrl} />
          ) : (
            <p className="text-13 text-ink-3">{t('preview.preparing', '正在准备预览…')}</p>
          )}
        </div>
      )}
      {branch === 'excalidraw' && (
        <div className="min-h-0 flex-1 bg-checker">
          <ExcalidrawView
            key={content.url ?? content.title}
            filename={content.title}
            text={content.text ?? ''}
            readOnly={content.readOnly}
            onSave={
              loader.saveText
                ? async (text) => {
                    try {
                      const next = await loader.saveText!(tabId, text, content.revision ?? '');
                      // 保存后 revision 变了：不更新的话下一次保存会被当成外部修改拒绝。
                      setDoc((current) =>
                        current
                          ? {
                              ...current,
                              content: { ...current.content, revision: next },
                            }
                          : current,
                      );
                      showToast({
                        variant: 'success',
                        title: t('excalidraw.saved', '画布已保存'),
                      });
                    } catch (cause) {
                      showToast({
                        variant: 'error',
                        title: errorTitle.save,
                        description: errorText(cause),
                      });
                    }
                  }
                : undefined
            }
          />
        </div>
      )}
      {(branch === 'docx' || branch === 'xlsx') &&
        (content.previewUrl ? (
          <Suspense
            fallback={
              <p className="p-4 text-13 text-ink-3">{t('auto.8e141609', '正在加载预览…')}</p>
            }
          >
            {branch === 'docx' ? (
              <DocxPreview key={content.previewUrl} url={content.previewUrl} />
            ) : (
              <SheetPreview key={content.previewUrl} url={content.previewUrl} />
            )}
          </Suspense>
        ) : (
          <p className="p-4 text-13 text-ink-3">{t('auto.9cbeebf6', '正在准备预览…')}</p>
        ))}
      {branch === 'pptx' && (
        <div className="flex min-h-0 flex-1 flex-col">
          {exported && (
            <OfficeExportBanner
              exported={exported}
              officeRef={doc.officeRef}
              onExported={onOfficeRefresh}
            />
          )}
          {exported?.previewUrl ? (
            <Suspense
              fallback={
                <p className="p-4 text-13 text-ink-3">{t('auto.9179e8b2', '正在加载阅读器…')}</p>
              }
            >
              <PdfReader
                key={exported.previewUrl}
                url={exported.previewUrl}
                scroll={scroll}
                onScroll={onScroll}
              />
            </Suspense>
          ) : (
            <OfficePromptCard
              title={content.title}
              officeRef={doc.officeRef}
              onExported={onOfficeRefresh}
            />
          )}
        </div>
      )}
      {branch === 'binary' && (
        <p className="p-6 text-13 text-ink-3">
          {t(
            'auto.c51b4c88',
            '这个文件不是 UTF-8 文本或体积过大，无法内嵌预览，请下载文件或用默认程序打开。',
          )}
        </p>
      )}
      {content.truncated && (branch === 'text' || branch === 'markdown') && (
        <p className="shrink-0 border-b px-4 py-2 text-xs text-ink-3">
          {t('auto.65182a69', '文件超过 1 MB，这里只显示开头部分。')}
        </p>
      )}
      {branch === 'text' && (
        <CodeViewer
          value={content.text ?? ''}
          filename={content.title}
          scroll={scroll}
          onScroll={onScroll}
        />
      )}
      {branch === 'markdown' && (content.text?.length ?? 0) > MARKDOWN_RENDER_MAX_CHARS && (
        <>
          <p className="shrink-0 border-b px-4 py-2 text-xs text-ink-3">
            {t('preview.markdownTooLarge', '文档较大，为免界面卡住这里按纯文本显示。')}
          </p>
          <CodeViewer
            value={content.text ?? ''}
            filename={content.title}
            scroll={scroll}
            onScroll={onScroll}
          />
        </>
      )}
      {branch === 'markdown' && (content.text?.length ?? 0) <= MARKDOWN_RENDER_MAX_CHARS && (
        <div
          className="min-h-0 flex-1 overflow-auto p-6 text-13 leading-relaxed [&_h1]:mb-4 [&_h1]:text-2xl [&_h2]:my-4 [&_h2]:text-xl [&_h3]:my-3 [&_p]:my-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 [&_pre]:overflow-auto [&_pre]:rounded-card [&_pre]:bg-code [&_pre]:p-4 [&_pre]:text-(--syntax-fg) [&_:not(pre)>code]:rounded [&_:not(pre)>code]:bg-code [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:text-(--syntax-operator) [&_blockquote]:border-l-2 [&_blockquote]:pl-4 [&_table]:border-collapse [&_td]:border [&_td]:p-2 [&_th]:border [&_th]:p-2"
          ref={scrollContainer}
          onScroll={(event) => onScroll(event.currentTarget.scrollTop)}
        >
          <div className="mx-auto w-full max-w-[60rem]">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                a: ({ href, children }) =>
                  href?.startsWith('#') ? (
                    <button
                      className="text-ink underline"
                      onClick={() => {
                        const target = scrollContainer.current?.querySelector(
                          `#${CSS.escape(href.slice(1))}`,
                        );
                        target?.scrollIntoView({ block: 'start', behavior: 'smooth' });
                      }}
                    >
                      {children}
                    </button>
                  ) : (
                    <button className="text-ink underline" onClick={() => href && openLink(href)}>
                      {children}
                    </button>
                  ),
                h1: ({ children }) => <h1 id={headingId(children)}>{children}</h1>,
                h2: ({ children }) => <h2 id={headingId(children)}>{children}</h2>,
                h3: ({ children }) => <h3 id={headingId(children)}>{children}</h3>,
                h4: ({ children }) => <h4 id={headingId(children)}>{children}</h4>,
                table: ({ children }) => (
                  <div className="my-3 overflow-x-auto rounded-card border border-line">
                    <table className="w-full border-collapse text-13">{children}</table>
                  </div>
                ),
                th: ({ children }) => (
                  <th className="border-b border-line bg-field px-3 py-2 text-left font-medium">
                    {children}
                  </th>
                ),
                td: ({ children }) => (
                  <td className="border-b border-line px-3 py-2 align-top">{children}</td>
                ),
                img: ({ src, alt }) =>
                  src ? (
                    <img
                      src={doc.resolveImage?.(src) ?? src}
                      alt={alt ?? ''}
                      className="mx-auto max-w-full rounded-card"
                      loading="lazy"
                    />
                  ) : null,
                code: ({ className, children }) => {
                  const language = /language-([\w+.-]+)/.exec(className ?? '')?.[1];
                  if (!language || !hljs.getLanguage(language))
                    return <code className={className}>{children}</code>;
                  return (
                    <code
                      className={className}
                      dangerouslySetInnerHTML={{
                        __html: hljs.highlight(String(children), { language }).value,
                      }}
                    />
                  );
                },
              }}
            >
              {content.text ?? ''}
            </ReactMarkdown>
          </div>
        </div>
      )}
    </section>
  );
}
