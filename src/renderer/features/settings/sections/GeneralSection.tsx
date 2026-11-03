import { useEffect, useState } from 'react';
import { Switch } from '@/components/ui/beautifului/atoms/Switch';
import {
  navEntries,
  navEntryLabel,
  useNavEntryAvailable,
  useNavEntryPrefs,
} from '../../../navigation/entries';
import { SectionHeader } from '../SectionHeader';
import { SettingRow } from '../SettingRow';
import { SettingsGroup } from '../SettingsGroup';
import { errorText } from '../../../workspace/store';
import { errorTitle, showToast } from '../../../app/toasts';
import { useChatPreferences } from '../../../app/chat-preferences';
import { SystemNotifications } from './SystemNotifications';
import { CacheUsage } from './CacheUsage';
import { SandboxSection } from './SandboxSection';
import { ExperimentSection } from './ExperimentSection';
import { UpdateControl } from '../UpdateControl';
import { t } from '../../../app/i18n';

export function GeneralSection() {
  // null 表示尚未读到当前状态，开关保持禁用避免闪烁出错误的默认值。
  const [openAtLogin, setOpenAtLogin] = useState<boolean | null>(null);
  const [watchPeek, setWatchPeek] = useState<boolean | null>(null);
  const [watchVoice, setWatchVoice] = useState<boolean | null>(null);
  const [voiceModel, setVoiceModel] = useState('whisper-1');
  const [busy, setBusy] = useState(false);
  const hiddenEntries = useNavEntryPrefs((state) => state.hidden);
  const setEntryVisible = useNavEntryPrefs((state) => state.setVisible);
  const entryAvailable = useNavEntryAvailable();
  const streamOutput = useChatPreferences((state) => state.streamOutput);
  const setStreamOutput = useChatPreferences((state) => state.setStreamOutput);

  useEffect(() => {
    void window.tiAgent?.settings
      .getOpenAtLogin()
      .then(setOpenAtLogin)
      .catch(() => setOpenAtLogin(false));
  }, []);

  useEffect(() => {
    void window.tiAgent?.settings
      .getWatchPeek()
      .then(setWatchPeek)
      .catch(() => setWatchPeek(false));
    void window.tiAgent?.settings
      .getWatchVoice()
      .then(setWatchVoice)
      .catch(() => setWatchVoice(false));
    void window.tiAgent?.settings
      .getVoiceModel()
      .then((model) => setVoiceModel(model))
      .catch(() => undefined);
  }, []);

  const toggleWatchPeek = async (next: boolean) => {
    try {
      setWatchPeek(window.tiAgent ? await window.tiAgent.settings.setWatchPeek(next) : next);
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    }
  };

  const toggleWatchVoice = async (next: boolean) => {
    try {
      setWatchVoice(window.tiAgent ? await window.tiAgent.settings.setWatchVoice(next) : next);
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    }
  };

  // 浏览器预览没有 preload，只维护选择态；桌面端经主进程持久化并同步系统启动项。
  const toggleOpenAtLogin = async (next: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      setOpenAtLogin(window.tiAgent ? await window.tiAgent.settings.setOpenAtLogin(next) : next);
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-10">
      <SectionHeader title={t('auto.835b700e', '通用')} />
      <div className="grid gap-2">
        <SettingsGroup title={t('auto.56410fc6', '启动')}>
          <SettingRow settingId="open-at-login" title={t('auto.f366b876', '开机自启动')}>
            <Switch
              checked={openAtLogin ?? false}
              disabled={openAtLogin === null || busy}
              label={t('auto.f366b876', '开机自启动')}
              onChange={(next) => void toggleOpenAtLogin(next)}
            />
          </SettingRow>
        </SettingsGroup>
      </div>
      <div className="grid gap-2">
        <SettingsGroup settingId="nav-entries" title={t('auto.a4f663c6', '导航入口')}>
          {navEntries.map((entry) => {
            const available = entryAvailable(entry.id);
            return (
              <SettingRow
                description={available ? undefined : t('auto.97a01d98', '功能已关闭')}
                key={entry.id}
                settingId={`nav-entry-${entry.id}`}
                title={navEntryLabel(entry)}
              >
                <Switch
                  checked={available && !hiddenEntries.includes(entry.id)}
                  disabled={!available}
                  label={t('auto.b54a72f9', '在导航中显示{{0}}', { 0: navEntryLabel(entry) })}
                  onChange={(next) => setEntryVisible(entry.id, next)}
                />
              </SettingRow>
            );
          })}
        </SettingsGroup>
      </div>
      <div className="grid gap-2">
        <SettingsGroup title={t('auto.4b3510b8', '聊天')}>
          <SettingRow
            description={t(
              'auto.fe556db3',
              '关掉后回复完成时一次性显示最终结果：长代码生成时界面不会反复重排。',
            )}
            settingId="stream-output"
            title={t('auto.c65e6c6e', '流式输出')}
          >
            <Switch
              checked={streamOutput}
              label={t('auto.c65e6c6e', '流式输出')}
              onChange={(next) => setStreamOutput(next)}
            />
          </SettingRow>
        </SettingsGroup>
      </div>
      <div className="grid gap-2">
        <SettingsGroup title={t('settings.watch', '看屏')}>
          <SettingRow
            description={t(
              'settings.watchPeekHint',
              '模型看完屏幕后，把它看到的那张图与结论弹在一个置顶小窗里，看一眼就自己收起。',
            )}
            settingId="watch-peek"
            title={t('settings.watchPeek', '看屏时弹出小窗')}
          >
            <Switch
              checked={watchPeek ?? false}
              disabled={watchPeek === null}
              label={t('settings.watchPeek', '看屏时弹出小窗')}
              onChange={(next) => void toggleWatchPeek(next)}
            />
          </SettingRow>
          <SettingRow
            description={t('settings.watchVoiceHint', '用系统自带的语音把回复念出来（会出声）。')}
            settingId="watch-voice"
            title={t('settings.watchVoice', '看屏时朗读回复')}
          >
            <Switch
              checked={watchVoice ?? false}
              disabled={watchVoice === null}
              label={t('settings.watchVoice', '看屏时朗读回复')}
              onChange={(next) => void toggleWatchVoice(next)}
            />
          </SettingRow>
        </SettingsGroup>
      </div>
      <div className="grid gap-2">
        <SettingsGroup title={t('settings.voiceInput', '语音输入')}>
          <SettingRow
            description={t(
              'settings.voiceModelHint',
              '语音转写用的模型名（OpenAI 兼容的服务商默认是 whisper-1）。服务商不支持转写时自动改用 Windows 自带识别。',
            )}
            settingId="voice-model"
            title={t('settings.voiceModel', '语音转写模型')}
          >
            <input
              aria-label={t('settings.voiceModel', '语音转写模型')}
              className="w-44 rounded-control bg-field px-2 py-1 text-13 outline-none focus-visible:border-accent"
              onChange={(event) => {
                const next = event.target.value;
                setVoiceModel(next);
                void window.tiAgent?.settings.setVoiceModel(next);
              }}
              placeholder="whisper-1"
              value={voiceModel}
            />
          </SettingRow>
        </SettingsGroup>
      </div>
      <SandboxSection />
      <SystemNotifications />
      <UpdateControl />
      <ExperimentSection />
      <CacheUsage />
    </div>
  );
}
