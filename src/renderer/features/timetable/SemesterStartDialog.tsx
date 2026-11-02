import { useState, type FormEvent } from 'react';
import { Dialog } from 'radix-ui';
import { X } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { formatMonthDay, dayMilliseconds, weekStartFor } from './timetable-format';
import { dialogPanel } from '../../components/ui/motion';
import { errorText } from '../../workspace/store';
import { cn } from '../../lib/utils';
import { t } from '../../app/i18n';

export function SemesterStartDialog({
  semester,
  semesterStart,
  onClose,
  onSaved,
}: {
  semester: string;
  semesterStart: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [value, setValue] = useState(semesterStart ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstWeek = value ? weekStartFor(value, 1) : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!value) return setError(t('auto.0716a53e', '请选择开学第一天'));
    setSaving(true);
    setError(null);
    try {
      await window.tiAgent!.timetable.setSemesterStart(semester, value);
      onSaved();
    } catch (reason) {
      setError(errorText(reason));
      setSaving(false);
    }
  };

  return (
    <Dialog.Root onOpenChange={(open) => !open && onClose()} open>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/30" />
        <Dialog.Content asChild aria-modal="true">
          <form
            className={cn(dialogPanel, 'flex max-w-[22.5rem] flex-col gap-4 p-5')}
            onSubmit={(event) => void submit(event)}
          >
            <div className="flex items-center justify-between">
              <Dialog.Title className="text-base font-semibold tracking-tight">
                {t('auto.3a11a350', '开学日期')}
              </Dialog.Title>
              <Button
                aria-label={t('auto.3fd47edc', '关闭')}
                className="-mr-2"
                onClick={onClose}
                size="icon-sm"
                variant="ghost"
              >
                <X />
              </Button>
            </div>
            <div className="grid gap-2">
              <div className="flex h-8 w-full items-center rounded-control bg-field px-2.5 text-13 text-ink shadow-hairline transition-[background-color,box-shadow] duration-150 focus-within:bg-surface focus-within:shadow-[0_0_0_1px_var(--bui-accent),0_0_0_3px_var(--bui-accent-tint)]">
                {/* 原生 date input：日历弹层跟随全局 color-scheme，值即 YYYY-MM-DD，选不满不会产出非法日期。 */}
                <input
                  aria-label={t('auto.3a11a350', '开学日期')}
                  autoFocus
                  className="w-full bg-transparent text-13 tabular-nums outline-none"
                  onChange={(event) => setValue(event.target.value)}
                  type="date"
                  value={value}
                />
              </div>
              {firstWeek ? (
                <p className="text-xs text-ink-3">
                  {t('auto.8b82a79c', '第 1 教学周：{{0}} –{{1}}{{2}}', {
                    0: formatMonthDay(firstWeek),
                    1: ' ',
                    2: formatMonthDay(new Date(firstWeek.getTime() + 6 * dayMilliseconds)),
                  })}
                </p>
              ) : null}
            </div>
            {error ? (
              <p className="break-words text-xs text-red" role="alert">
                {error}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button onClick={onClose} variant="ghost">
                {t('auto.2cd0f3be', '取消')}
              </Button>
              <Button disabled={saving} type="submit">
                {saving ? t('auto.ff509c9b', '保存中…') : t('auto.a3030bf8', '保存')}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
