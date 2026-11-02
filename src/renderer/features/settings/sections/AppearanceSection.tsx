import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import {
  fontSizeMax,
  fontSizeMin,
  zoomLevels,
  type FontId,
  type IconPreference,
  type Locale,
  type ThemePreference,
  type ZoomPreference,
} from '../../../../shared/api';
import { LOCALES } from '../../../../shared/i18n';
import { CODE_FONTS, UI_FONTS } from '../../../../shared/fonts';
import { useI18n, useLocaleStore } from '../../../app/i18n';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../components/ui/select';
import { ensureFont } from '../../../app/fonts';
import { cn } from '../../../lib/utils';
import { StepperControl } from '../../../components/ui/stepper';
import blackLogo from '../../../../../assets/TI_Agent_black_bg.svg';
import whiteLogo from '../../../../../assets/TI_Agent_white_bg.svg';
import { SectionHeader } from '../SectionHeader';
import { SettingRow } from '../SettingRow';
import { SettingsGroup } from '../SettingsGroup';
import { errorText } from '../../../workspace/store';
import { errorTitle, showToast } from '../../../app/toasts';

const themes: Array<{ id: ThemePreference; label: string; labelKey: string }> = [
  { id: 'light', label: '浅色', labelKey: 'appearance.theme.light' },
  { id: 'system', label: '跟随系统', labelKey: 'appearance.theme.system' },
  { id: 'dark', label: '深色', labelKey: 'appearance.theme.dark' },
];

const icons: Array<{ id: IconPreference; label: string; labelKey: string; src: string }> = [
  { id: 'white', label: '白底', labelKey: 'appearance.icon.white', src: whiteLogo },
  { id: 'black', label: '黑底', labelKey: 'appearance.icon.black', src: blackLogo },
];

// 缩放档位标签直接由档位值换算为百分比，与系统显示缩放的写法一致。
const zoomLabel = (zoom: ZoomPreference) => `${Math.round(zoom * 100)}%`;

/**
 * 主题卡片缩略图：面板与三条骨架都取主题 token，靠 `bui-light` / `dark` 把卡片单独切到对应主题，
 * 所以深色主题下浅色卡片仍显示浅色；「跟随系统」左右各半。
 */
function ThemePreview({ mode }: { mode: ThemePreference }) {
  const bars = (
    <>
      <span className="h-2 w-[70%] rounded-full bg-ink" />
      <span className="h-2 w-[46%] rounded-full bg-bui-accent" />
      <span className="h-2 w-[58%] rounded-full bg-ink-3" />
    </>
  );
  if (mode === 'system') {
    return (
      <div className="grid grid-cols-2 overflow-hidden rounded-control shadow-hairline">
        <div className="bui-light grid content-center gap-2 bg-surface px-3 py-4">{bars}</div>
        <div className="dark grid content-center gap-2 bg-surface px-3 py-4">{bars}</div>
      </div>
    );
  }
  return (
    <div
      className={cn(
        'grid content-center gap-2 rounded-control bg-surface px-3 py-4 shadow-hairline',
        mode === 'dark' ? 'dark' : 'bui-light',
      )}
    >
      {bars}
    </div>
  );
}

// 每个外观选项（主题/图标/缩放/字号）独立的写入状态：互不阻塞，失败经 toast 提示。
function useOptionSave(failureTitle: string = errorTitle.save) {
  const [busy, setBusy] = useState(false);
  const save = async (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await operation();
    } catch (cause) {
      showToast({ variant: 'error', title: failureTitle, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };
  return { busy, save };
}

export function AppearanceSection({
  codeFont,
  fontSize,
  onCodeFontChange,
  onFontSizeChange,
  onThemeChange,
  onUiFontChange,
  onZoomChange,
  theme,
  uiFont,
  zoom,
}: {
  codeFont: FontId;
  fontSize: number;
  onCodeFontChange: (font: FontId) => Promise<void>;
  onFontSizeChange: (size: number) => Promise<void>;
  onThemeChange: (theme: ThemePreference) => Promise<void>;
  onUiFontChange: (font: FontId) => Promise<void>;
  onZoomChange: (zoom: ZoomPreference) => Promise<void>;
  theme: ThemePreference;
  uiFont: FontId;
  zoom: ZoomPreference;
}) {
  const [icon, setIcon] = useState<IconPreference>('white');
  const [locale, setLocale] = useState<Locale>('zh-CN');
  const [fontBusy, setFontBusy] = useState(false);
  const { t } = useI18n();
  const themeSave = useOptionSave();
  const iconSave = useOptionSave();
  const zoomSave = useOptionSave();
  // 字体失败要说「字体不可用」而不是「保存失败」：下载不上时设置其实已经存下去了。
  const fontSave = useOptionSave(t('auto.abbe904a', '字体不可用'));

  useEffect(() => {
    void window.tiAgent?.settings
      .getIcon()
      .then(setIcon)
      .catch(() => {});
    void window.tiAgent?.settings
      .getLocale()
      .then(setLocale)
      .catch(() => {});
  }, []);

  const selectTheme = (next: ThemePreference) => {
    if (next === theme || themeSave.busy) return;
    void themeSave.save(() => onThemeChange(next));
  };

  // 浏览器预览没有 preload，只维护选择态；桌面端经主进程持久化。
  const selectIcon = (next: IconPreference) => {
    if (next === icon || iconSave.busy) return;
    void iconSave.save(async () => {
      setIcon(window.tiAgent ? await window.tiAgent.settings.setIcon(next) : next);
    });
  };

  const selectZoom = (next: ZoomPreference) => {
    if (next === zoom || zoomSave.busy) return;
    void zoomSave.save(() => onZoomChange(next));
  };

  const selectFontSize = (next: number) => {
    if (next === fontSize || fontSave.busy) return;
    void fontSave.save(() => onFontSizeChange(next));
  };

  // 字体与语言：设置改完立刻生效（CSS 变量与语言 store 都是即时生效的）。
  const selectLocale = (next: Locale) => {
    if (next === locale || fontSave.busy) return;
    void fontSave.save(async () => {
      const saved = window.tiAgent ? await window.tiAgent.settings.setLocale(next) : next;
      setLocale(saved);
      useLocaleStore.getState().setLocale(saved);
    });
  };

  const selectUiFont = async (next: FontId) => {
    if (next === uiFont || fontSave.busy) return;
    setFontBusy(true);
    try {
      await fontSave.save(async () => {
        await onUiFontChange(next);
      });
      // 系统没装的要先下载：下不成要说清楚，否则用户以为换了字体，其实用的是兜底。
      await ensureFont('ui', next);
    } catch (cause) {
      showToast({
        variant: 'error',
        title: t('auto.abbe904a', '字体不可用'),
        description: errorText(cause),
      });
    } finally {
      setFontBusy(false);
    }
  };

  const selectCodeFont = async (next: FontId) => {
    if (next === codeFont || fontSave.busy) return;
    setFontBusy(true);
    try {
      await fontSave.save(async () => {
        await onCodeFontChange(next);
      });
      await ensureFont('code', next);
    } catch (cause) {
      showToast({
        variant: 'error',
        title: t('auto.abbe904a', '字体不可用'),
        description: errorText(cause),
      });
    } finally {
      setFontBusy(false);
    }
  };

  return (
    <div className="grid gap-10">
      <SectionHeader title={t('appearance.title', '外观')} />
      {/* 四个设置项一行一项：标签贴左、控件右对齐同一竖线，分组容器承担边界。 */}
      <SettingsGroup>
        {/* 主题三选一占满整行：缩略图卡片比色块更能说明「切过去长什么样」。 */}
        <div className="grid gap-3 border-b border-line py-3.5" data-setting-id="theme">
          <h3 className="text-13 font-medium text-ink">{t('auto.788db1cf', '主题')}</h3>
          {/* 恒三列：窗口最小宽 600px，三张卡片各约 180px 仍是可读缩略图，比堆成三行更好分辨。 */}
          <div
            aria-label={t('auto.788db1cf', '主题')}
            className="grid grid-cols-3 gap-2"
            role="group"
          >
            {themes.map(({ id, label, labelKey }) => (
              <button
                aria-pressed={theme === id}
                className={cn(
                  'relative grid content-start gap-2 rounded-card border p-2 transition-colors',
                  theme === id ? 'border-ink' : 'border-line hover:border-line-strong',
                )}
                disabled={themeSave.busy}
                key={id}
                onClick={() => selectTheme(id)}
                type="button"
              >
                <ThemePreview mode={id} />
                {/* 选中标记贴在缩略图角上：文案不因勾选出现而位移。 */}
                {theme === id ? (
                  <span className="absolute right-1 top-1 grid size-4 place-items-center rounded-full bg-ink text-surface">
                    <Check className="size-2.5" strokeWidth={2.5} />
                  </span>
                ) : null}
                <span
                  className={cn(
                    'text-center text-xs',
                    theme === id ? 'font-medium text-ink' : 'text-ink-3',
                  )}
                >
                  {t(labelKey, label)}
                </span>
              </button>
            ))}
          </div>
        </div>
        <SettingRow settingId="zoom" title={t('appearance.zoom', '页面缩放')}>
          <StepperControl
            canDecrease={zoom > zoomLevels[0]}
            canIncrease={zoom < zoomLevels.at(-1)!}
            display={zoomLabel(zoom)}
            label={t('auto.6ea534cb', '页面缩放')}
            onStep={(delta) => {
              const next = zoomLevels[zoomLevels.indexOf(zoom) + delta];
              if (next) selectZoom(next);
            }}
          />
        </SettingRow>
        {/* 字号是全局基准：改它等于改根元素 font-size，文字、图标与间距一起缩放。 */}
        <SettingRow settingId="font-size" title={t('appearance.fontSize', '字号')}>
          <StepperControl
            canDecrease={fontSize > fontSizeMin}
            canIncrease={fontSize < fontSizeMax}
            display={`${fontSize}px`}
            input={{
              min: fontSizeMin,
              max: fontSizeMax,
              unit: 'px',
              value: fontSize,
              onChange: selectFontSize,
            }}
            label={t('auto.f71561b5', '字号')}
            onStep={(delta) => selectFontSize(fontSize + delta)}
          />
        </SettingRow>
        <SettingRow settingId="language" title={t('appearance.language', '界面语言')}>
          <Select onValueChange={(value) => selectLocale(value as Locale)} value={locale}>
            <SelectTrigger aria-label={t('auto.3d138685', '界面语言')} className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LOCALES.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow
          description={
            fontBusy
              ? t('appearance.font.downloading', '正在下载字体…')
              : t(
                  'appearance.uiFont.hint',
                  '系统没装的会自动下载后启用（中文约 20 MB，拉丁文字约 1 MB）。',
                )
          }
          settingId="ui-font"
          title={t('appearance.uiFont', '界面字体')}
        >
          <Select
            disabled={fontBusy}
            onValueChange={(value) => void selectUiFont(value as FontId)}
            value={uiFont}
          >
            <SelectTrigger aria-label={t('auto.52a039f4', '界面字体')} className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {UI_FONTS.map((font) => (
                <SelectItem key={font.id} value={font.id}>
                  {font.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow
          description={
            fontBusy
              ? t('appearance.font.downloading', '正在下载字体…')
              : t(
                  'appearance.codeFont.hint',
                  '用于代码块、终端与差异视图；没装的会自动下载后启用。',
                )
          }
          settingId="code-font"
          title={t('appearance.codeFont', '代码字体')}
        >
          <Select
            disabled={fontBusy}
            onValueChange={(value) => void selectCodeFont(value as FontId)}
            value={codeFont}
          >
            <SelectTrigger aria-label={t('auto.e4210733', '代码字体')} className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CODE_FONTS.map((font) => (
                <SelectItem key={font.id} value={font.id}>
                  {font.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow
          description={t('appearance.icon.restart', '重启应用后生效。')}
          settingId="icon"
          title={t('appearance.icon', '应用图标')}
        >
          <div
            aria-label={t('auto.c96905bc', '应用图标')}
            className="flex flex-wrap items-center gap-2"
            role="group"
          >
            {icons.map(({ id, label, labelKey, src }) => (
              <button
                aria-label={t(labelKey, label)}
                aria-pressed={icon === id}
                className={cn(
                  'relative rounded-card border border-line p-2 transition-colors',
                  icon === id ? 'border-ink bg-hover' : 'border-line hover:bg-hover',
                )}
                disabled={iconSave.busy}
                key={id}
                onClick={() => selectIcon(id)}
                title={t(labelKey, label)}
                type="button"
              >
                <img alt="" className="size-12 rounded-control border border-line" src={src} />
                {icon === id ? (
                  <span className="absolute -right-1.5 -top-1.5 grid size-4 place-items-center rounded-full bg-ink text-surface">
                    <Check className="size-2.5" strokeWidth={2.5} />
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </SettingRow>
      </SettingsGroup>
    </div>
  );
}
