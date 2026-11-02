// 界面语言的视图状态：设置里的选择在这里生效，各处用 useI18n() 取译文。
//
// 不用 Context：语言是全局事实（菜单、标签、提示都要读），放 store 里谁都能直接订阅，
// 不用一层层往下传。启动瞬间先读 localStorage 镜像（与主题、字号同一套做法），避免闪一下中文。
import { create } from 'zustand';
import { DEFAULT_LOCALE, translate, type Locale } from '../../shared/i18n';

const localeStorageKey = 'ti-agent.locale';

function initialLocale(): Locale {
  if (typeof localStorage === 'undefined') return DEFAULT_LOCALE;
  const stored = localStorage.getItem(localeStorageKey);
  return stored === 'en' || stored === 'zh-CN' ? stored : DEFAULT_LOCALE;
}

export const useLocaleStore = create<{ locale: Locale; setLocale: (locale: Locale) => void }>(
  (set) => ({
    locale: initialLocale(),
    setLocale: (locale) => {
      try {
        localStorage.setItem(localeStorageKey, locale);
      } catch {
        // 写不进去（隐私模式、配额满）不该挡住切换：语言事实在本进程内已经变了。
      }
      set({ locale });
    },
  }),
);

/**
 * 取译文：`t('key', '中文')`。
 *
 * 英文包里没有这个 key 就用中文 —— 翻译没跟上时界面仍然可读，只是那几句还是中文。
 */
export function useI18n() {
  const locale = useLocaleStore((state) => state.locale);
  return {
    locale,
    t: (key: string, fallback: string, vars?: Record<string, string | number>) =>
      translate(locale, key, fallback, vars),
  };
}
