/**
 * 编辑失败时的候选提示。
 *
 * 内核的 edit 要求 oldText 在文件里唯一。匹配到多处、或者一处都没找到时，
 * 它只丢一句英文报错 —— 模型不知道该改哪一处，只能把整个文件重读一遍再猜，
 * 这正是「反复读同一个文件、改不对」空转的来源。
 *
 * 这里把候选算出来：重复时列出每一处的行号与片段；找不到时列出最接近的几行。
 */

/** 统一换行：文件可能是 CRLF，oldText 常常是 LF。 */
function normalize(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

/** 折叠空白：只看结构差异时用得上。 */
function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** 某处位置所在的行号（从 1 开始）。 */
function lineAt(content: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i += 1) if (content[i] === '\n') line += 1;
  return line;
}

/** 截断成一行、限长：候选片段太长就把后面的内容挤爆提示框。 */
function snippet(line: string, limit = 120): string {
  const text = line.trim();
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

/** 公共前缀长度：拿它当相似度，够用且不用引第三方库。 */
function commonPrefixLength(left: string, right: string): number {
  const max = Math.min(left.length, right.length);
  let index = 0;
  while (index < max && left[index] === right[index]) index += 1;
  return index;
}

/**
 * 算出候选提示；没有候选返回 undefined（调用方保留原始报错）。
 *
 * @param content 文件原文
 * @param oldText 模型给的待替换文本
 */
export function editFailureHints(content: string, oldText: string): string | undefined {
  const text = normalize(content);
  const needle = normalize(oldText);
  if (!needle.trim()) return undefined;

  // 一、匹配到多处：把每一处列出来（行号 + 该处片段）。
  const spots: number[] = [];
  let from = 0;
  for (;;) {
    const at = text.indexOf(needle, from);
    if (at < 0) break;
    spots.push(at);
    from = at + Math.max(1, needle.length);
  }
  if (spots.length > 1) {
    const lines = spots.map((at) => {
      const end = text.indexOf('\n', at);
      const line = text.slice(at, end < 0 ? undefined : end);
      return `  第 ${lineAt(text, at)} 行：${snippet(line)}`;
    });
    return `这段文字在文件里有 ${spots.length} 处：\n${lines.join('\n')}\n请多带几行上下文，让它只匹配一处。`;
  }

  // 恰好一处：文本是唯一的（这次失败跟唯一性无关），不给候选。
  if (spots.length === 1) return undefined;

  // 二、一处都没找到：列出最接近的几行（按空白折叠后的公共前缀长度排）。
  const firstLine = collapse(needle.split('\n')[0] ?? '');
  if (!firstLine) return undefined;
  const candidates = text
    .split('\n')
    .map((line, index) => ({ index, line, score: commonPrefixLength(collapse(line), firstLine) }))
    .filter((item) => item.score >= 4 && item.line.trim())
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  if (!candidates.length) return undefined;
  const lines = candidates.map((item) => `  第 ${item.index + 1} 行：${snippet(item.line)}`);
  return `文件里没有这段文字。最接近的几行是：\n${lines.join('\n')}\n请按它的实际写法改（注意缩进与换行）。`;
}
