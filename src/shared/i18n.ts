/**
 * 界面语言：自建运行时，不引依赖。
 *
 * 中文直接写在调用点（`t('key', '中文')`），英文放在语言包里；包里没有的落回中文 ——
 * 翻译没跟上时界面仍然可读，只是那几句还是中文。这样新增语言不必一次改完所有文案。
 *
 * 主进程没有 React，原生菜单自己带一份标签表（见 menuLabels）：两边共用同一个英文包，
 * 键名一致，校验脚本（scripts/check-i18n.ts）会盯住两边不漂。
 */
import { en } from './locales/en';

export type Locale = 'zh-CN' | 'en';

export const LOCALES: { id: Locale; label: string }[] = [
  { id: 'zh-CN', label: '简体中文' },
  { id: 'en', label: 'English' },
];

export const DEFAULT_LOCALE: Locale = 'zh-CN';

export function isLocale(value: unknown): value is Locale {
  return value === 'zh-CN' || value === 'en';
}

/** {{name}} 占位符：没给值就原样留着，别渲染成 undefined。 */
export function interpolate(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text;
  return text.replace(/\{\{(\w+)\}\}/g, (whole, key: string) =>
    key in vars ? String(vars[key]) : whole,
  );
}

/** 取译文：当前语言没有就用调用点给的中文。 */
export function translate(
  locale: Locale,
  key: string,
  fallback: string,
  vars?: Record<string, string | number>,
): string {
  const text = locale === 'en' ? (en[key] ?? fallback) : fallback;
  return interpolate(text, vars);
}

/** 原生菜单的标签（主进程用）。 */
export function menuLabels(locale: Locale): Record<string, string> {
  return {
    settings: translate(locale, 'menu.settings', '设置…'),
    newChat: translate(locale, 'menu.newChat', '新建对话'),
    newProject: translate(locale, 'menu.newProject', '新建项目'),
    close: translate(locale, 'menu.close', '关闭窗口'),
    edit: translate(locale, 'menu.edit', '编辑'),
    view: translate(locale, 'menu.view', '视图'),
    window: translate(locale, 'menu.window', '窗口'),
  };
}
