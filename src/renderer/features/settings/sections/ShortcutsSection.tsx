import { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { Button } from '../../../components/ui/button';
import {
  acceleratorFromEvent,
  acceleratorKeys,
  findShortcutConflicts,
  isDigitFamily,
  shortcutActions,
  shortcutGroups,
  type ShortcutActionId,
} from '../../../../shared/keybindings';
import { useShortcuts } from '../../../app/shortcuts';
import { SectionHeader } from '../SectionHeader';
import { SettingsGroup } from '../SettingsGroup';
import { errorText } from '../../../workspace/store';
import { showToast } from '../../../app/toasts';
import { platform } from '../../../lib/platform';
import { t } from '../../../app/i18n';

/** 键位串 → 可读文本（错误提示用）。 */
function acceleratorText(accelerator: string | null, family?: 'digit'): string {
  if (!accelerator) return t('auto.e026c669', '未绑定');
  return acceleratorKeys(accelerator, platform, family).join(' + ');
}

/** 设置 › 快捷键：查看并修改全局与工作台快捷键（局部编辑器键位不在此表内）。 */
export function ShortcutsSection() {
  const bindings = useShortcuts((state) => state.bindings);
  const [recording, setRecording] = useState<ShortcutActionId | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = async (id: ShortcutActionId, accelerator: string | null) => {
    if (busy) return;
    const conflict = findShortcutConflicts({ ...bindings, [id]: accelerator }).find((item) =>
      item.actionIds.includes(id),
    );
    if (conflict) {
      const owner = shortcutActions.find(
        (item) => item.id !== id && conflict.actionIds.includes(item.id),
      )!;
      setError(
        t('auto.57c63bdc', '{{0}} 已被「{{1}}」占用，请换一个组合。', {
          0: acceleratorText(conflict.accelerator),
          1: owner.label,
        }),
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await useShortcuts.getState().setBinding(id, accelerator);
      setRecording(null);
    } catch (cause) {
      showToast({
        variant: 'error',
        title:
          shortcutActions.find((item) => item.id === id)?.defaultKeys === accelerator
            ? t('auto.fd6ac536', '恢复默认失败')
            : t('auto.2ad83d66', '保存快捷键失败'),
        description: errorText(cause),
      });
    } finally {
      setBusy(false);
    }
  };

  // 录制：捕获阶段抢在 AppShell 的窗口级派发之前消费按键，避免边录制边触发动作。
  useEffect(() => {
    if (!recording) return;
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setRecording(null);
        setError(null);
        return;
      }
      if (event.key === 'Backspace' || event.key === 'Delete') {
        void apply(recording, null);
        return;
      }
      // 只按修饰键时继续等待完整组合。
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return;
      const accelerator = acceleratorFromEvent(event, platform);
      if (!accelerator) return;
      const action = shortcutActions.find((item) => item.id === recording);
      if (action?.family === 'digit' && !isDigitFamily(accelerator)) {
        setError(t('auto.07d5d72b', '该快捷键作用于第 N 个工作组，需要以数字 1…9 结尾。'));
        return;
      }
      void apply(recording, accelerator);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [recording, bindings, busy]);

  const conflicts = findShortcutConflicts(bindings);

  return (
    <div className="grid gap-10" data-setting-id="shortcuts">
      <SectionHeader
        title={t('auto.ee263818', '快捷键')}
        action={
          <Button
            disabled={busy}
            onClick={() => {
              setError(null);
              setBusy(true);
              void useShortcuts
                .getState()
                .resetAll()
                .catch((cause) =>
                  showToast({
                    variant: 'error',
                    title: t('auto.fd6ac536', '恢复默认失败'),
                    description: errorText(cause),
                  }),
                )
                .finally(() => setBusy(false));
            }}
            size="sm"
            variant="secondary"
          >
            {t('auto.3b6c48ce', '全部恢复默认')}
          </Button>
        }
      />
      {error && (
        <p className="text-xs text-red" role="alert">
          {error}
        </p>
      )}
      {conflicts.length > 0 && (
        <p className="text-xs text-warning" role="status">
          {conflicts
            .map((conflict) => {
              const labels = conflict.actionIds
                .map((id) => shortcutActions.find((item) => item.id === id)?.label ?? id)
                .join('、');
              const action = shortcutActions.find((item) => item.id === conflict.actionIds[0]);
              return t('auto.6af220df', '{{0}} 被「{{1}}」共用', {
                0: acceleratorText(conflict.accelerator, action?.family),
                1: labels,
              });
            })
            .join('；')}
        </p>
      )}
      {shortcutGroups().map((group) => (
        <SettingsGroup key={group.title} title={group.title}>
          {group.actions.map((action) => {
            const accelerator = bindings[action.id];
            const isRecording = recording === action.id;
            return (
              <div
                className="flex items-center justify-between gap-3 border-b py-3 last:border-0"
                data-setting-id={`shortcut-${action.id}`}
                key={action.id}
              >
                <span className="min-w-0 truncate text-13">{action.label}</span>
                <span className="flex shrink-0 items-center gap-1.5">
                  <button
                    aria-label={t('auto.a1693387', '修改「{{0}}」的快捷键', { 0: action.label })}
                    className="rounded-control px-1 py-0.5 transition-colors hover:bg-hover"
                    disabled={busy}
                    onClick={() => {
                      setError(null);
                      setRecording(isRecording ? null : action.id);
                    }}
                    type="button"
                  >
                    {isRecording ? (
                      <span className="text-xs text-ink-3">
                        {t('auto.72a1a88a', '按下新的按键…')}
                      </span>
                    ) : accelerator ? (
                      <span className="flex items-center gap-1">
                        {acceleratorKeys(accelerator, platform, action.family).map((key) => (
                          <kbd
                            className="inline-flex h-6 min-w-6 items-center justify-center rounded-chip bg-field px-1.5 text-xs font-medium text-ink-2 shadow-hairline"
                            key={key}
                          >
                            {key}
                          </kbd>
                        ))}
                      </span>
                    ) : (
                      <span className="text-xs text-ink-3">{t('auto.e026c669', '未绑定')}</span>
                    )}
                  </button>
                  {accelerator !== action.defaultKeys ? (
                    <Button
                      aria-label={t('auto.4913e580', '恢复「{{0}}」的默认快捷键', {
                        0: action.label,
                      })}
                      disabled={busy}
                      onClick={() => void apply(action.id, action.defaultKeys)}
                      size="icon-xs"
                      title={t('auto.ba2e93e7', '恢复默认')}
                      variant="ghost"
                    >
                      <RotateCcw />
                    </Button>
                  ) : null}
                </span>
              </div>
            );
          })}
        </SettingsGroup>
      ))}
    </div>
  );
}
