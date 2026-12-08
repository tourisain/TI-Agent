import { createContext, useContext, type ReactNode } from 'react';
import type { TabId } from '../../../shared/layout';
import type { DocumentContent } from '../../../shared/api';
import type { ResourceRef } from '../../../shared/resources';

/** loadDocument 的结果：文档内容 + 呈现所需的定位上下文（由接线方按条目/资料解析）。 */
export interface LoadedDocument {
  content: DocumentContent;
  /** pptx 导出/快速预览的定位引用；指向工作区条目的资源。 */
  officeRef?: ResourceRef;
  /** 本地 Markdown 的相对图片改写为受限资源协议；不传则按原样输出。 */
  resolveImage?: (src: string) => string;
  /** 本地磁盘文件：窗口聚焦时强制重读（外部编辑刷新），文本文件用语法高亮查看器。 */
  watchesDisk?: boolean;
}

/**
 * PreviewTab 的内容接入（注入接口）：preview 域不感知条目树与读取 IPC，由 workspace 镜像接线。
 * tabKey 形如 preview:{entryId}。
 */
export interface ContentLoader {
  /** 读取 TabKey 对应的文档（重载/导出后重读同一路径）。 */
  loadDocument(tabKey: TabId): Promise<LoadedDocument>;
  /** 文档内链接分流：交主进程走系统浏览器。 */
  openLink(url: string): void;
  /** 保存 .excalidraw 画布（只对可写来源实现）；返回新 revision，下次保存要用它。 */
  saveText?(tabKey: TabId, text: string, revision: string): Promise<string>;
  /** pptx 导出完成通知（如刷新目录树）；文档重读由 PreviewTab 自理。 */
  onExported?(tabKey: TabId): void;
}

export const ContentLoaderContext = createContext<ContentLoader | null>(null);

export function ContentLoaderProvider({
  loader,
  children,
}: {
  loader: ContentLoader;
  children: ReactNode;
}) {
  return <ContentLoaderContext.Provider value={loader}>{children}</ContentLoaderContext.Provider>;
}

export function useContentLoader(): ContentLoader {
  const loader = useContext(ContentLoaderContext);
  if (!loader) throw new Error('ContentLoaderProvider 未挂载');
  return loader;
}
