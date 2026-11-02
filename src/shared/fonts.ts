/**
 * 界面字体与代码字体。
 *
 * 每项是一个 CSS font-family 栈：选中的字体排在前面，后面跟系统兜底。
 * **逐字符回退**：拉丁字形用选中的字体，中文字形落到后面系统里的中文字体 ——
 * 选 Inter 不会让中文变成缺字方块。
 *
 * 系统没装的字体在切换时自动下载（见 src/main/fonts.ts），装得上才轮到它。
 * 系统自带的（Segoe UI、PingFang SC、Consolas…）没有下载源，装不上就落回兜底。
 */

export interface FontDownload {
  /** Google Fonts 的家族查询串（空格写成 +）。 */
  query: string;
  /** 要下载的字重；没下的那些字重由浏览器合成。 */
  weights: number[];
}

export interface FontOption {
  id: string;
  label: string;
  /** 主字体名：注册与探测都用它。 */
  family: string;
  /** CSS font-family 值（已带引号与兜底）。 */
  stack: string;
  /** 可下载来源；没有就是系统字体。 */
  download?: FontDownload;
}

/** 已下载的一个字重文件。 */
export interface FontFaceFile {
  /** 字体目录下的文件名（主进程自己起的，外部只认这个名字）。 */
  file: string;
  weight: number;
  style: string;
}

/** 已下载的一个字体家族。 */
export interface FontFamilyFiles {
  /** CSS font-family 名。 */
  family: string;
  faces: FontFaceFile[];
}

/** 界面字体：无衬线。 */
export const UI_FONTS: FontOption[] = [
  {
    id: 'system',
    label: '系统默认',
    family: 'system-ui',
    stack: "'Segoe UI Variable', 'Segoe UI', 'Microsoft YaHei UI', 'PingFang SC', sans-serif",
  },
  {
    id: 'inter',
    label: 'Inter',
    family: 'Inter',
    stack: "Inter, 'Segoe UI Variable', 'Microsoft YaHei UI', 'PingFang SC', sans-serif",
    download: { query: 'Inter', weights: [400, 500, 600, 700] },
  },
  {
    id: 'segoe',
    label: 'Segoe UI / 微软雅黑',
    family: 'Segoe UI Variable',
    stack: "'Segoe UI Variable', 'Segoe UI', 'Microsoft YaHei UI', 'PingFang SC', sans-serif",
  },
  {
    id: 'pingfang',
    label: '苹方 / PingFang SC',
    family: 'PingFang SC',
    stack: "'PingFang SC', 'Microsoft YaHei UI', 'Segoe UI Variable', sans-serif",
  },
  {
    id: 'noto',
    label: '思源黑体 / Noto Sans SC',
    family: 'Noto Sans SC',
    stack: "'Noto Sans SC', 'Microsoft YaHei UI', 'Segoe UI Variable', sans-serif",
    // 中文一个字重约 10 MB，只取常规与粗体：再多的字重是钱，不是效果。
    download: { query: 'Noto+Sans+SC', weights: [400, 700] },
  },
  {
    id: 'serif',
    label: '衬线 / Noto Serif SC',
    family: 'Noto Serif SC',
    stack: "'Noto Serif SC', 'Songti SC', SimSun, Georgia, serif",
    download: { query: 'Noto+Serif+SC', weights: [400, 700] },
  },
];

/** 代码字体：等宽。 */
export const CODE_FONTS: FontOption[] = [
  {
    id: 'system',
    label: '系统默认',
    family: 'system-ui',
    stack: "'Cascadia Code', Consolas, 'SF Mono', Menlo, 'DejaVu Sans Mono', monospace",
  },
  {
    id: 'cascadia',
    label: 'Cascadia Code',
    family: 'Cascadia Code',
    stack: "'Cascadia Code', Consolas, 'SF Mono', Menlo, monospace",
    download: { query: 'Cascadia+Code', weights: [400, 600, 700] },
  },
  {
    id: 'consolas',
    label: 'Consolas',
    family: 'Consolas',
    stack: "Consolas, 'Cascadia Code', 'SF Mono', Menlo, monospace",
  },
  {
    id: 'sfmono',
    label: 'SF Mono / Menlo',
    family: 'SF Mono',
    stack: "'SF Mono', Menlo, Consolas, 'Cascadia Code', monospace",
  },
  {
    id: 'jetbrains',
    label: 'JetBrains Mono',
    family: 'JetBrains Mono',
    stack: "'JetBrains Mono', 'Cascadia Code', Consolas, Menlo, monospace",
    download: { query: 'JetBrains+Mono', weights: [400, 500, 600, 700] },
  },
  {
    id: 'mono-serif',
    label: '等宽 / Noto Sans Mono',
    family: 'Noto Sans Mono',
    // 中文等宽（Sarasa/Noto Sans Mono CJK）没有可下载的开源版本，
    // 装了就优先用它们的中文字形，没装就落到系统的中文字体。
    stack:
      "'Noto Sans Mono', 'Sarasa Mono SC', 'Noto Sans Mono CJK SC', 'Cascadia Code', Consolas, monospace",
    download: { query: 'Noto+Sans+Mono', weights: [400, 700] },
  },
];

export const DEFAULT_UI_FONT = 'system';
export const DEFAULT_CODE_FONT = 'system';

/** 取一项；认不到就用默认档。 */
export function fontOption(kind: 'ui' | 'code', id: string | undefined): FontOption {
  const list = kind === 'ui' ? UI_FONTS : CODE_FONTS;
  return list.find((item) => item.id === id) ?? list[0]!;
}

/** 取一项的 font-family 栈；认不到就用默认档。 */
export function fontStack(kind: 'ui' | 'code', id: string | undefined): string {
  return fontOption(kind, id).stack;
}
