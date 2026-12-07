// Obsidian 的 Markdown 语义：Properties（frontmatter）、Callout、双链。
//
// 这层是纯函数 + remark 插件，不碰 DOM 与 React：渲染层用它渲染，
// 主进程的测试也直接 import 它测纯逻辑（同一份判定，不写两遍）。
//
// mdast 的完整类型在依赖树里（unified 的传递依赖），仓库根没有可直接 import 的
// @types/mdast —— 这里只声明真正用到的字段。
export interface RemarkNode {
  type: string;
  value?: string;
  children?: RemarkNode[];
  data?: { hName?: string; hProperties?: Record<string, unknown> };
  [key: string]: unknown;
}

/** 一条 Properties 属性（frontmatter 里的 key: value）。 */
export interface FrontmatterProperty {
  key: string;
  value: string;
}

/** 笔记拆成属性与正文：frontmatter 不进 Markdown 解析器（它会被当成标题与分隔线）。 */
export interface SplitNote {
  properties: FrontmatterProperty[];
  body: string;
}

/** frontmatter 只认文件开头的 --- 块；没有闭合就算没有。 */
const FRONTMATTER = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** 属性值去掉引号；数组 [a, b] 拍成 a, b。 */
function normalizeValue(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('[') && trimmed.endsWith(']'))
    return trimmed
      .slice(1, -1)
      .split(',')
      .map((part) => part.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean)
      .join(', ');
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  )
    return trimmed.slice(1, -1);
  return trimmed;
}

/** 拆出 frontmatter 属性与正文；没有 frontmatter 时正文原样返回。 */
export function splitFrontmatter(text: string): SplitNote {
  const match = FRONTMATTER.exec(text);
  if (!match) return { properties: [], body: text };
  const properties: FrontmatterProperty[] = [];
  for (const line of match[1]!.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const colon = trimmed.indexOf(':');
    if (colon <= 0) continue;
    const key = trimmed.slice(0, colon).trim();
    if (key) properties.push({ key, value: normalizeValue(trimmed.slice(colon + 1)) });
  }
  return { properties, body: text.slice(match[0].length) };
}

/** Callout 标记：[!NOTE] / [!warning]- / [!TIP] 标题。 */
const CALLOUT_MARKER = /^\[!([A-Za-z]+)\][+-]?[ \t]*(.*)$/;

/** 识别 Callout 标记；不是标记时返回 null。 */
export function parseCalloutMarker(text: string): { type: string; title: string } | null {
  const match = CALLOUT_MARKER.exec(text.trim());
  if (!match) return null;
  return { type: match[1]!.toUpperCase(), title: (match[2] ?? '').trim() };
}

/** 抽出正文里的双链目标（[[笔记名]] / [[笔记名|别名]]）。 */
export function extractWikiLinks(text: string): string[] {
  const links: string[] = [];
  for (const match of text.matchAll(/\[\[([^[\]\n]+)\]\]/g)) links.push(match[1]!.trim());
  return links;
}

/** 双链拆成目标与显示文本；[[笔记#小节]] 的锚点不参与查找，显示文本取笔记名。 */
export function parseWikiLink(raw: string): { target: string; alias: string } {
  const [name, alias] = raw.split('|');
  const trimmed = (name ?? '').trim();
  const target = trimmed.split('#')[0]!.trim();
  const label = (alias ?? '').trim();
  return { target, alias: label || target };
}

/** 双链在渲染层用的地址前缀：href 以它开头就是 Vault 内部链接。 */
export const WIKI_LINK_SCHEME = 'obsidian://note/';

/** 文本节点里的双链换成 link 节点：段落里与表格单元格里都走这一条。 */
function splitWikiLinks(node: RemarkNode): RemarkNode[] {
  const value = node.value ?? '';
  if (!value.includes('[[')) return [node];
  const pattern = /\[\[([^[\]\n]+)\]\]/g;
  const out: RemarkNode[] = [];
  let cursor = 0;
  for (let match = pattern.exec(value); match; match = pattern.exec(value)) {
    if (match.index > cursor) out.push({ type: 'text', value: value.slice(cursor, match.index) });
    const { target, alias } = parseWikiLink(match[1]!);
    out.push({
      type: 'link',
      url: `${WIKI_LINK_SCHEME}${encodeURIComponent(target)}`,
      children: [{ type: 'text', value: alias }],
    });
    cursor = match.index + match[0].length;
  }
  if (cursor === 0) return [node];
  if (cursor < value.length) out.push({ type: 'text', value: value.slice(cursor) });
  return out;
}

/** Callout：> [!NOTE] 标题 + 引用正文 → 带类型的提示框。 */
function transformCallout(node: RemarkNode): void {
  const children = node.children ?? [];
  const first = children[0];
  if (!first || first.type !== 'paragraph') return;
  const text = (first.children ?? []).map((child) => child.value ?? '').join('');
  const marker = parseCalloutMarker(text);
  if (!marker) return;
  node.data = {
    ...node.data,
    hName: 'div',
    hProperties: {
      className: ['obs-callout', `obs-callout-${marker.type.toLowerCase()}`],
    },
  };
  const title: RemarkNode = {
    type: 'paragraph',
    data: { hName: 'div', hProperties: { className: 'obs-callout-title' } },
    children: [{ type: 'text', value: marker.title || marker.type }],
  };
  node.children = [title, ...children.slice(1)];
}

/** 深度优先改写：blockquote 变 Callout，text 里的双链变 link。 */
function transform(parent: RemarkNode): void {
  const children = parent.children;
  if (!children) return;
  const next: RemarkNode[] = [];
  for (const child of children) {
    if (child.type === 'blockquote') transformCallout(child);
    else if (child.type === 'text') {
      next.push(...splitWikiLinks(child));
      continue;
    }
    transform(child);
    next.push(child);
  }
  parent.children = next;
}

/** remark 插件：Callout 与双链。 */
export function remarkObsidian() {
  return (tree: RemarkNode): void => {
    transform(tree);
  };
}
