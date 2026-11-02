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

export function GeneralSection() {
  // null 表示尚未读到当前状态，开关保持禁用避免闪烁出错误的默认值。
  const [openAtLogin, setOpenAtLogin] = useState<boolean | null>(null);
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
      <SectionHeader title="通用" />
      <div className="grid gap-2">
        <SettingsGroup title="启动">
          <SettingRow settingId="open-at-login" title="开机自启动">
            <Switch
              checked={openAtLogin ?? false}
              disabled={openAtLogin === null || busy}
              label="开机自启动"
              onChange={(next) => void toggleOpenAtLogin(next)}
            />
          </SettingRow>
        </SettingsGroup>
      </div>
      <div className="grid gap-2">
        <SettingsGroup settingId="nav-entries" title="导航入口">
          {navEntries.map((entry) => {
            const available = entryAvailable(entry.id);
            return (
              <SettingRow
                description={available ? undefined : '功能已关闭'}
                key={entry.id}
                settingId={`nav-entry-${entry.id}`}
                title={navEntryLabel(entry)}
              >
                <Switch
                  checked={available && !hiddenEntries.includes(entry.id)}
                  disabled={!available}
                  label={`在导航中显示${navEntryLabel(entry)}`}
                  onChange={(next) => setEntryVisible(entry.id, next)}
                />
              </SettingRow>
            );
          })}
        </SettingsGroup>
      </div>
      <div className="grid gap-2">
        <SettingsGroup title="聊天">
          <SettingRow
            description="关掉后回复完成时一次性显示最终结果：长代码生成时界面不会反复重排。"
            settingId="stream-output"
            title="流式输出"
          >
            <Switch
              checked={streamOutput}
              label="流式输出"
              onChange={(next) => setStreamOutput(next)}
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
