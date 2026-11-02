import { useState } from 'react';
import { Folder } from 'lucide-react';
import type { WorkbenchLayout } from '../../../../shared/layout';
import { Button } from '../../../components/ui/button';
import { SectionHeader } from '../SectionHeader';
import { SettingRow } from '../SettingRow';
import { SettingsGroup } from '../SettingsGroup';
import { errorText, useWorkspaceStore } from '../../../workspace/store';
import { errorTitle, showToast } from '../../../app/toasts';
import { t } from '../../../app/i18n';

/** 重置后的默认布局：单组空标签（workbench 的 createDefaultLayout 同构）。 */
const defaultLayout: WorkbenchLayout = {
  root: { type: 'group', id: 'primary', tabs: [], active: null },
  focus: 'primary',
  maximized: null,
};

/** 当前项目 id：与 App 导航一致的 localStorage 键；空串表示无项目（通用布局）。 */
function currentProjectId(): string | null {
  const raw =
    typeof localStorage === 'undefined' ? null : localStorage.getItem('ti-agent.workspace.project');
  return raw ? raw : null;
}

/** 设置 › 工作区：工作目录与当前项目布局重置。 */
export function WorkspaceSection() {
  const directory = useWorkspaceStore((state) => state.workspace.directory);
  const [busy, setBusy] = useState(false);
  const [resetConfirm, setResetConfirm] = useState(false);

  const chooseDirectory = () => {
    void window.tiAgent?.workspace
      .chooseDirectory()
      .then(() => useWorkspaceStore.getState().refresh())
      .catch((cause) =>
        showToast({
          variant: 'error',
          title: t('auto.1df45b02', '选择目录失败'),
          description: errorText(cause),
        }),
      );
  };

  // 重置 = 把当前项目布局写回默认单组：下次进入该项目（或重启）时生效。
  const resetLayout = async () => {
    if (!window.tiAgent || busy) return;
    setBusy(true);
    try {
      await window.tiAgent.layout.save(currentProjectId(), defaultLayout);
      setResetConfirm(false);
      showToast({
        variant: 'success',
        title: t('auto.e2327d5a', '布局已重置'),
        description: t('auto.d3597615', '下次进入该项目时生效。'),
      });
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.reset, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-10">
      <SectionHeader title={t('auto.37979829', '工作区')} />
      <SettingsGroup>
        <SettingRow settingId="work-directory" title={t('auto.3db7b06b', '工作目录')}>
          <div className="flex items-center justify-end gap-3">
            <span className="truncate text-xs text-ink-3" title={directory || undefined}>
              {directory || t('auto.1182c545', '未选择')}
            </span>
            <Button onClick={chooseDirectory} size="sm" variant="secondary">
              <Folder />
              {t('auto.c11330b8', '选择')}
            </Button>
          </div>
        </SettingRow>
        <SettingRow settingId="reset-layout" title={t('auto.55d23640', '布局重置')}>
          <div className="grid content-start justify-items-end gap-1.5">
            {resetConfirm ? (
              <div className="flex items-center gap-2">
                <Button
                  disabled={busy}
                  onClick={() => void resetLayout()}
                  size="sm"
                  variant="destructive"
                >
                  {t('auto.96f2cb4f', '确认重置')}
                </Button>
                <Button onClick={() => setResetConfirm(false)} size="sm" variant="ghost">
                  {t('auto.2cd0f3be', '取消')}
                </Button>
              </div>
            ) : (
              <Button
                disabled={busy || !window.tiAgent}
                onClick={() => {
                  setResetConfirm(true);
                }}
                size="sm"
                variant="secondary"
              >
                {t('auto.88c5a7c5', '重置当前项目布局')}
              </Button>
            )}
          </div>
        </SettingRow>
      </SettingsGroup>
    </div>
  );
}
