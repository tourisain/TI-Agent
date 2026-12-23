/**
 * 流式 Markdown 的冻结切分：把已经写完的块与还在写的尾部切开，
 * 稳定部分交给静态渲染（memo 后整段冻结），只有尾部每帧重新解析。
 *
 * 只在空行处切；围栏代码块、$$ 数学块、列表内部（含松散列表跨空行）都不切。
 */

const fenceOpen = /^ {0,3}(`{3,}|~{3,})/;
const fenceClose = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const listItem = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:\s|$)/;

export function splitStableMarkdown(text: string): { stable: string; tail: string } {
  const lines = text.split('\n');
  // 每行的起始偏移；末尾多一项用于越界保护。
  const starts: number[] = [0];
  for (const line of lines) starts.push(starts.at(-1)! + line.length + 1);
  let fence: { char: string; size: number } | null = null;
  let inMath = false;
  let inList = false;
  let stableEnd = -1;
  let tailStart = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const trimmed = line.trim();
    if (fence) {
      const close = fenceClose.exec(line);
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.size) fence = null;
      continue;
    }
    if (inMath) {
      if (trimmed.endsWith('$$')) inMath = false;
      continue;
    }
    if (trimmed === '') {
      let next = index + 1;
      while (next < lines.length && lines[next]!.trim() === '') next += 1;
      if (next >= lines.length) continue;
      const following = lines[next]!;
      // 松散列表中间的空行：切开会让列表断成两截（编号与段落包裹方式都变）。
      if (inList && (listItem.test(following) || /^\s/.test(following))) continue;
      stableEnd = starts[index]!;
      tailStart = starts[next]!;
      inList = false;
      continue;
    }
    const open = fenceOpen.exec(line);
    if (open) {
      const marker = open[1]!;
      // 反引号围栏的 info string 不能再含反引号（```x``` 是行内代码，不是围栏）。
      if (!(marker[0] === '`' && line.slice(open[0].length).includes('`'))) {
        fence = { char: marker[0]!, size: marker.length };
        continue;
      }
    }
    if (trimmed === '$$') {
      inMath = true;
      continue;
    }
    if (trimmed.startsWith('$$') && !trimmed.endsWith('$$')) {
      inMath = true;
      continue;
    }
    if (listItem.test(line)) inList = true;
    else if (!/^\s/.test(line)) inList = false;
  }
  if (stableEnd < 0 || tailStart < 0) return { stable: '', tail: text };
  const stable = text.slice(0, stableEnd).trimEnd();
  if (!stable) return { stable: '', tail: text };
  return { stable, tail: text.slice(tailStart) };
}
