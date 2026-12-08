import { useState } from 'react';
import { Folder } from 'lucide-react';
import type { WorkbenchLayout } from '../../../../shared/layout';
import type { RuntimeStatus } from '../../../../shared/runtimes';
import { Button } from '../../../components/ui/button';
import { SectionHeader } from '../SectionHeader';
import { SettingRow } from '../SettingRow';
import { SettingsGroup } from '../SettingsGroup';
import { errorText, useWorkspaceStore } from '../../../workspace/store';
import { errorTitle, showToast } from '../../../app/toasts';
import { cn } from '../../../lib/utils';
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
  // 运行时检测结果：null = 还没检测过；空数组 = 检测中。
  const [runtimes, setRuntimes] = useState<RuntimeStatus[] | null>(null);
  const [probing, setProbing] = useState(false);

  const probeRuntimes = async () => {
    if (!window.tiAgent || probing) return;
    setProbing(true);
    try {
      setRuntimes(await window.tiAgent.runtimes.probe());
    } catch (cause) {
      showToast({
        variant: 'error',
        title: t('runtimes.failed', '检测运行时失败'),
        description: errorText(cause),
      });
    } finally {
      setProbing(false);
    }
  };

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
      <SettingsGroup>
        <SettingRow
          settingId="dev-runtimes"
          title={t('runtimes.title', '开发运行时')}
          description={t(
            'runtimes.description',
            '检测本机的 Python、Node.js、Java 与 Go。只读取版本号，不改任何环境。',
          )}
        >
          <Button
            disabled={probing || !window.tiAgent}
            onClick={() => void probeRuntimes()}
            size="sm"
            variant="secondary"
          >
            {probing ? t('runtimes.probing', '检测中…') : t('runtimes.probe', '检测')}
          </Button>
        </SettingRow>
        {runtimes?.map((runtime) => (
          <div
            className="flex items-start justify-between gap-3 border-t border-line px-4 py-2.5"
            key={runtime.id}
          >
            <div className="min-w-0">
              <p className="text-13 text-ink">{runtime.name}</p>
              {/* 没装或跑不起来时直接给下一步：只报「没装」等于把问题丢回给用户。 */}
              {runtime.hint && (
                <p className="mt-0.5 text-xs leading-relaxed text-ink-3">{runtime.hint}</p>
              )}
            </div>
            <span
              className={cn(
                'shrink-0 font-mono text-xs',
                runtime.found ? 'text-ink-2' : 'text-ink-3',
              )}
            >
              {runtime.found
                ? (runtime.version ?? t('runtimes.noVersion', '已安装'))
                : t('runtimes.missing', '未检测到')}
            </span>
          </div>
        ))}
      </SettingsGroup>
    </div>
  );
}
