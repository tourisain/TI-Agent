// 主题/缩放/字号/字体/语言的应用与 localStorage 镜像。
import { useEffect, useState } from 'react';
import type { FontId, Locale, ThemePreference, ZoomPreference } from '../../shared/api';
import { fontSizeDefault, fontSizeMax, fontSizeMin } from '../../shared/api';
import { fontStack } from '../../shared/fonts';
import { ensureFont } from './fonts';
import { useLocaleStore } from './i18n';

const themeStorageKey = 'ti-agent.theme';
const fontSizeStorageKey = 'ti-agent.font-size';
const uiFontStorageKey = 'ti-agent.ui-font';
const codeFontStorageKey = 'ti-agent.code-font';
function clampFontSize(value: number): number {
  return Math.min(fontSizeMax, Math.max(fontSizeMin, Math.round(value)));
}

function initialTheme(): ThemePreference {
  const theme = localStorage.getItem(themeStorageKey);
  return theme === 'light' || theme === 'dark' ? theme : 'system';
}

// 与主题同理：localStorage 缓存避免启动瞬间回退默认字号。
function initialFontSize(): number {
  const stored = Number(localStorage.getItem(fontSizeStorageKey));
  if (Number.isFinite(stored) && stored > 0) return clampFontSize(stored);
  return fontSizeDefault;
}

/** 界面字体与代码字体：认不到的 id 落回默认档（字体没装就自动降到下一档）。 */
function initialUiFont(): FontId {
  return localStorage.getItem(uiFontStorageKey) ?? 'system';
}

function initialCodeFont(): FontId {
  return localStorage.getItem(codeFontStorageKey) ?? 'system';
}

/**
 * 应用字体栈到根元素：界面读 --font-ui，代码区（font-mono 工具类）读 --font-code。
 *
 * 设置里改字体与启动时恢复走同一处 —— 两处各写一遍 CSS 变量迟早会漂。
 */
export function applyFonts(ui: FontId, code: FontId): void {
  const root = document.documentElement;
  root.style.setProperty('--font-ui', fontStack('ui', ui));
  root.style.setProperty('--font-code', fontStack('code', code));
}

/** 桌面端主题/缩放事实在主进程 DB；这里持视图状态、应用 CSS 效果并镜像到 localStorage。 */
export function useAppearance() {
  const [theme, setTheme] = useState<ThemePreference>(initialTheme);
  const [zoom, setZoom] = useState<ZoomPreference>(1);
  const [fontSize, setFontSize] = useState<number>(initialFontSize);
  const [uiFont, setUiFont] = useState<FontId>(initialUiFont);
  const [codeFont, setCodeFont] = useState<FontId>(initialCodeFont);

  // 生效主题只由 .dark / .light 表达：跟随系统时按媒体查询解析，让所有 token（含 beautiful-ui
  // 只认 .dark 的那套）走同一条路径。
  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && media.matches);
      root.classList.toggle('dark', dark);
      root.classList.toggle('light', !dark);
    };
    apply();
    localStorage.setItem(themeStorageKey, theme);
    if (theme !== 'system') return;
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  // 根元素字号即用户设置：rem 派生的文字、间距与图标一起缩放。
  useEffect(() => {
    document.documentElement.style.fontSize = `${fontSize}px`;
    localStorage.setItem(fontSizeStorageKey, String(fontSize));
  }, [fontSize]);

  // 字体走 CSS 变量：界面读 --font-ui，代码区（font-mono 工具类）读 --font-code。
  useEffect(() => {
    applyFonts(uiFont, codeFont);
    localStorage.setItem(uiFontStorageKey, uiFont);
    localStorage.setItem(codeFontStorageKey, codeFont);
    // 字体栈只是「想要谁」：系统没装的要先下载，字体到位才有完整效果。
    void ensureFont('ui', uiFont).catch((error) => console.error('[fonts]', error));
    void ensureFont('code', codeFont).catch((error) => console.error('[fonts]', error));
  }, [uiFont, codeFont]);

  // 浏览器预览没有主进程缩放，用 CSS zoom 降级；桌面端由主进程 setZoomFactor 生效。
  useEffect(() => {
    if (!window.tiAgent) document.documentElement.style.zoom = String(zoom);
  }, [zoom]);

  useEffect(() => {
    void window.tiAgent?.settings
      .getTheme()
      .then(setTheme)
      .catch(() => {});
    void window.tiAgent?.settings
      .getZoom()
      .then(setZoom)
      .catch(() => {});
    void window.tiAgent?.settings
      .getFontSize()
      .then(setFontSize)
      .catch(() => {});
    void window.tiAgent?.settings
      .getFonts()
      .then((fonts) => {
        setUiFont(fonts.ui);
        setCodeFont(fonts.code);
      })
      .catch(() => {});
    void window.tiAgent?.settings
      .getLocale()
      .then((locale) => useLocaleStore.getState().setLocale(locale))
      .catch(() => {});
  }, []);

  const changeTheme = async (next: ThemePreference) => {
    if (!window.tiAgent) {
      setTheme(next);
      return;
    }
    setTheme(await window.tiAgent.settings.setTheme(next));
  };

  const changeZoom = async (next: ZoomPreference) => {
    if (!window.tiAgent) {
      setZoom(next);
      return;
    }
    setZoom(await window.tiAgent.settings.setZoom(next));
  };

  const changeFontSize = async (next: number) => {
    if (!window.tiAgent) {
      setFontSize(clampFontSize(next));
      return;
    }
    setFontSize(await window.tiAgent.settings.setFontSize(next));
  };

  const changeUiFont = async (next: FontId) => {
    if (!window.tiAgent) {
      setUiFont(next);
      return;
    }
    const saved = await window.tiAgent.settings.setFonts({ ui: next, code: codeFont });
    setUiFont(saved.ui);
  };

  const changeCodeFont = async (next: FontId) => {
    if (!window.tiAgent) {
      setCodeFont(next);
      return;
    }
    const saved = await window.tiAgent.settings.setFonts({ ui: uiFont, code: next });
    setCodeFont(saved.code);
  };

  const changeLocale = async (next: Locale) => {
    if (!window.tiAgent) {
      useLocaleStore.getState().setLocale(next);
      return;
    }
    const saved = await window.tiAgent.settings.setLocale(next);
    useLocaleStore.getState().setLocale(saved);
  };

  return {
    theme,
    zoom,
    fontSize,
    uiFont,
    codeFont,
    changeTheme,
    changeZoom,
    changeFontSize,
    changeUiFont,
    changeCodeFont,
    changeLocale,
  };
}
