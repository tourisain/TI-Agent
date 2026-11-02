/**
 * 界面字体与代码字体。
 *
 * 每项是一个 CSS font-family 栈：选中的字体排在前面，后面跟系统兜底。
 * 字体没装就自动落到下一档 —— 界面不能因为缺一个字体就变成默认字体。
 * 跨平台共用的几项（Inter、Segoe UI、PingFang、SF Mono…）写在栈里，各平台各取自己那份。
 */

export interface FontOption {
  id: string;
  label: string;
  /** CSS font-family 值（已带引号与兜底）。 */
  stack: string;
}

/** 界面字体：无衬线。 */
export const UI_FONTS: FontOption[] = [
  {
    id: 'system',
    label: '系统默认',
    stack: "Inter, 'Segoe UI Variable', 'Microsoft YaHei UI', 'PingFang SC', sans-serif",
  },
  {
    id: 'inter',
    label: 'Inter',
    stack: "Inter, 'Segoe UI Variable', 'Microsoft YaHei UI', 'PingFang SC', sans-serif",
  },
  {
    id: 'segoe',
    label: 'Segoe UI / 微软雅黑',
    stack: "'Segoe UI Variable', 'Segoe UI', 'Microsoft YaHei UI', 'PingFang SC', sans-serif",
  },
  {
    id: 'pingfang',
    label: '苹方 / PingFang SC',
    stack: "'PingFang SC', 'Microsoft YaHei UI', 'Segoe UI Variable', sans-serif",
  },
  {
    id: 'noto',
    label: '思源黑体 / Noto Sans SC',
    stack: "'Noto Sans SC', 'Source Han Sans SC', 'Microsoft YaHei UI', sans-serif",
  },
  {
    id: 'serif',
    label: '衬线 / Serif',
    stack: "'Songti SC', 'SimSun', Georgia, 'Times New Roman', serif",
  },
];

/** 代码字体：等宽。 */
export const CODE_FONTS: FontOption[] = [
  {
    id: 'system',
    label: '系统默认',
    stack: "'Cascadia Code', Consolas, 'SF Mono', Menlo, 'DejaVu Sans Mono', monospace",
  },
  {
    id: 'cascadia',
    label: 'Cascadia Code',
    stack: "'Cascadia Code', Consolas, 'SF Mono', Menlo, monospace",
  },
  {
    id: 'consolas',
    label: 'Consolas',
    stack: "Consolas, 'Cascadia Code', 'SF Mono', Menlo, monospace",
  },
  {
    id: 'sfmono',
    label: 'SF Mono / Menlo',
    stack: "'SF Mono', Menlo, Consolas, 'Cascadia Code', monospace",
  },
  {
    id: 'jetbrains',
    label: 'JetBrains Mono',
    stack: "'JetBrains Mono', 'Cascadia Code', Consolas, Menlo, monospace",
  },
  {
    id: 'mono-serif',
    label: '等宽衬线 / Mono Serif',
    stack: "'Sarasa Mono SC', 'Noto Sans Mono CJK SC', 'Cascadia Code', Consolas, monospace",
  },
];

export const DEFAULT_UI_FONT = 'system';
export const DEFAULT_CODE_FONT = 'system';

/** 取一项的 font-family 栈；认不到就用默认档。 */
export function fontStack(kind: 'ui' | 'code', id: string | undefined): string {
  const list = kind === 'ui' ? UI_FONTS : CODE_FONTS;
  const found = list.find((item) => item.id === id) ?? list[0]!;
  return found.stack;
}
