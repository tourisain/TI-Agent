import { useEffect, useState } from 'react';
import { Switch } from '@/components/ui/beautifului/atoms/Switch';
import { SegmentedControl } from '../../../components/ui/beautifului/atoms/SegmentedControl';
import {
  VOICE_POLISH_MODES,
  type VoicePolishMode,
  type VoicePolishSettings,
} from '../../../../shared/api';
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
import { ResourceUsage } from './ResourceUsage';
import { SandboxSection } from './SandboxSection';
import { ExperimentSection } from './ExperimentSection';
import { UpdateControl } from '../UpdateControl';
import { t } from '../../../app/i18n';

const polishModeIds = VOICE_POLISH_MODES.map((mode) => mode.id);
const polishLabels = Object.fromEntries(
  VOICE_POLISH_MODES.map((mode) => [mode.id, mode.label]),
) as Record<VoicePolishMode, string>;

export function GeneralSection() {
  // null 表示尚未读到当前状态，开关保持禁用避免闪烁出错误的默认值。
  const [openAtLogin, setOpenAtLogin] = useState<boolean | null>(null);
  const [keepAwake, setKeepAwake] = useState<boolean | null>(null);
  const [offlineMode, setOfflineMode] = useState<boolean | null>(null);
  const [watchPeek, setWatchPeek] = useState<boolean | null>(null);
  const [watchVoice, setWatchVoice] = useState<boolean | null>(null);
  const [voiceModel, setVoiceModel] = useState('whisper-1');
  const [voiceEndpoint, setVoiceEndpoint] = useState('');
  const [voicePolish, setVoicePolish] = useState<VoicePolishSettings | null>(null);
  const [polishDraft, setPolishDraft] = useState<{ style: string; dictionary: string } | null>(
    null,
  );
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
    void window.tiAgent?.settings
      .getKeepAwake()
      .then(setKeepAwake)
      .catch(() => setKeepAwake(false));
    void window.tiAgent?.settings
      .getOfflineMode()
      .then(setOfflineMode)
      .catch(() => setOfflineMode(false));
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
    void window.tiAgent?.settings
      .getVoiceEndpoint()
      .then((url) => setVoiceEndpoint(url))
      .catch(() => undefined);
    void window.tiAgent?.settings
      .getVoicePolish()
      .then((saved) => {
        setVoicePolish(saved);
        setPolishDraft({ style: saved.style, dictionary: saved.dictionary });
      })
      .catch(() => undefined);
  }, []);

  const toggleOfflineMode = async (next: boolean) => {
    try {
      setOfflineMode(window.tiAgent ? await window.tiAgent.settings.setOfflineMode(next) : next);
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    }
  };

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

  /** 语音润色设置：模式立即存，文本框在失焦时存。 */
  const saveVoicePolish = async (next: VoicePolishSettings) => {
    try {
      const saved = await window.tiAgent!.settings.setVoicePolish(next);
      setVoicePolish(saved);
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    }
  };

  // 浏览器预览没有 preload，只维护选择态；桌面端经主进程持久化并同步系统启动项。
  const toggleKeepAwake = async (next: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      setKeepAwake(window.tiAgent ? await window.tiAgent.settings.setKeepAwake(next) : next);
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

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
          <SettingRow
            description={t(
              'settings.keepAwakeHint',
              '打开后系统不会因为空闲而挂起应用，定时任务与长命令不会跑到一半被中断；屏幕照常熄屏。',
            )}
            settingId="keep-awake"
            title={t('settings.keepAwake', '防止休眠')}
          >
            <Switch
              checked={keepAwake ?? false}
              disabled={keepAwake === null || busy}
              label={t('settings.keepAwake', '防止休眠')}
              onChange={(next) => void toggleKeepAwake(next)}
            />
          </SettingRow>
        </SettingsGroup>
      </div>
      <div className="grid gap-2">
        <SettingsGroup
          description={t(
            'settings.offlineModeHint',
            '打开后 Agent 不再与公网上的服务通信：只用本机推理服务，联网搜索、抓网页、内置浏览器自动操作与更新检查都不做。你自己手动开网页不受影响。',
          )}
          settingId="offline-mode"
          title={t('settings.offlineModeGroup', '离线模式')}
        >
          <SettingRow
            description={t(
              'settings.offlineModeRow',
              '钉死了云端模型的会话会显示「模型不可用」—— 内容不会被偷偷发出去。',
            )}
            settingId="offline-mode-enabled"
            title={t('settings.offlineModeEnabled', '启用离线模式')}
          >
            <Switch
              checked={offlineMode ?? false}
              disabled={offlineMode === null}
              label={t('settings.offlineModeEnabled', '启用离线模式')}
              onChange={(next) => void toggleOfflineMode(next)}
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
          <SettingRow
            description={t(
              'settings.voiceEndpointHint',
              '留空＝用当前模型服务转写。填了就只用它：填本机地址就用你自己的显卡跑转写，音频不出本机；whisper.cpp 的 whisper-server 也支持。',
            )}
            settingId="voice-endpoint"
            title={t('settings.voiceEndpoint', '转写服务地址')}
          >
            <input
              aria-label={t('settings.voiceEndpoint', '转写服务地址')}
              className="w-44 rounded-control bg-field px-2 py-1 text-13 outline-none focus-visible:border-accent"
              onChange={(event) => setVoiceEndpoint(event.target.value)}
              // 失焦才存：边打字边写盘会把半截地址也存进去。
              onBlur={() => {
                void window.tiAgent?.settings
                  .setVoiceEndpoint(voiceEndpoint)
                  .then((url) => setVoiceEndpoint(url))
                  .catch((cause) =>
                    showToast({
                      variant: 'error',
                      title: errorTitle.save,
                      description: errorText(cause),
                    }),
                  );
              }}
              placeholder={t('settings.voiceEndpointPlaceholder', 'http://127.0.0.1:8080')}
              value={voiceEndpoint}
            />
          </SettingRow>
          <SettingRow
            description={t(
              'settings.voicePolishHint',
              '转写之后让模型把口语整理成能用的文字：去口头语、补标点，或者整理成一段能直接贴给模型的提示词。润色失败就用原文，一个字也不丢。',
            )}
            settingId="voice-polish-mode"
            title={t('settings.voicePolish', '语音润色')}
          >
            <SegmentedControl
              disabled={voicePolish === null}
              labels={polishLabels}
              onChange={(next) =>
                void saveVoicePolish({
                  mode: next,
                  style: polishDraft?.style ?? '',
                  dictionary: polishDraft?.dictionary ?? '',
                })
              }
              options={polishModeIds}
              value={voicePolish?.mode ?? 'off'}
            />
          </SettingRow>
          <SettingRow
            description={t(
              'settings.voicePolishStyleHint',
              '追加在整理要求之后的话：想要的语气、格式与忌讳。留空则不加。',
            )}
            settingId="voice-polish-style"
            title={t('settings.voicePolishStyle', '自定义风格')}
          >
            <textarea
              aria-label={t('settings.voicePolishStyle', '自定义风格')}
              className="min-h-20 w-72 rounded-control bg-field px-2.5 py-1.5 text-13 leading-relaxed text-ink shadow-hairline outline-none placeholder:text-ink-3 focus-visible:bg-surface focus-visible:shadow-[0_0_0_1px_var(--bui-accent),0_0_0_3px_var(--bui-accent-tint)]"
              disabled={polishDraft === null}
              maxLength={4000}
              onBlur={() => {
                if (!voicePolish || !polishDraft) return;
                void saveVoicePolish({ ...voicePolish, ...polishDraft });
              }}
              onChange={(event) =>
                setPolishDraft((draft) => (draft ? { ...draft, style: event.target.value } : draft))
              }
              placeholder={t(
                'settings.voicePolishStylePlaceholder',
                '例如：中文标点；不要用 emoji；保留我说的数字与专有名词。',
              )}
              rows={3}
              value={polishDraft?.style ?? ''}
            />
          </SettingRow>
          <SettingRow
            description={t(
              'settings.voicePolishDictionaryHint',
              '一行一个专有名词。转写时当作提示给识别引擎，润色时也照这个拼写。',
            )}
            settingId="voice-polish-dictionary"
            title={t('settings.voicePolishDictionary', '词典热词')}
          >
            <textarea
              aria-label={t('settings.voicePolishDictionary', '词典热词')}
              className="min-h-20 w-72 rounded-control bg-field px-2.5 py-1.5 text-13 leading-relaxed text-ink shadow-hairline outline-none placeholder:text-ink-3 focus-visible:bg-surface focus-visible:shadow-[0_0_0_1px_var(--bui-accent),0_0_0_3px_var(--bui-accent-tint)]"
              disabled={polishDraft === null}
              maxLength={8000}
              onBlur={() => {
                if (!voicePolish || !polishDraft) return;
                void saveVoicePolish({ ...voicePolish, ...polishDraft });
              }}
              onChange={(event) =>
                setPolishDraft((draft) =>
                  draft ? { ...draft, dictionary: event.target.value } : draft,
                )
              }
              placeholder={t(
                'settings.voicePolishDictionaryPlaceholder',
                'TI Agent\nPi Coding Agent\nbetter-sqlite3',
              )}
              rows={3}
              value={polishDraft?.dictionary ?? ''}
            />
          </SettingRow>
        </SettingsGroup>
      </div>
      <SandboxSection />
      <SystemNotifications />
      <UpdateControl />
      <ExperimentSection />
      <CacheUsage />
      <ResourceUsage />
    </div>
  );
}
