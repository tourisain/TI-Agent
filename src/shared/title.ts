/**
 * 会话标题：把用户那段话压成一行能看的标题。
 *
 * 直接 slice 会把 markdown 记号、代码块和换行都带进标题，侧边栏里看着像一段被截断的正文。
 * 这里只做三件事：去掉代码块与记号、压成一行、按字（不是按 UTF-16 单元）截断。
 */
const MAX_TITLE = 40;

export function taskTitle(text: string, fallback = '新对话'): string {
  const flat = text
    // 开头的斜杠命令是操作，不是内容。
    .replace(/^\s*\/[a-z][\w:-]*(\s+|$)/i, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/[#>*_`~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!flat) return fallback;
  // 按字符数组截断：中文与 emoji 不会被切成半个。
  const chars = [...flat];
  if (chars.length <= MAX_TITLE) return flat.replace(/[\s，,。.；;：:、-]+$/, '');
  return (
    chars
      .slice(0, MAX_TITLE)
      .join('')
      .replace(/[\s，,。.；;：:、-]+$/, '') + '…'
  );
}
