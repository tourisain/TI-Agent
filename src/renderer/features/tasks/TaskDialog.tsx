import { useState } from 'react';
import { Dialog } from 'radix-ui';
import type { TaskItem, TaskSchedule } from '../../../shared/api';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select';
import { dialogOverlay, dialogPanel } from '../../components/ui/motion';
import { errorText } from '../../workspace/store';
import { toLocalInput } from './task-format';
import { t } from '../../app/i18n';

type RepeatKind = TaskSchedule['kind'];

/** 惰性求值：模块级常量在导入时定型，那时语言包还没从主进程加载。 */
const repeatOptions = (): { kind: RepeatKind; label: string }[] => [
  { kind: 'once', label: t('auto.d736c7e4', '一次') },
  { kind: 'daily', label: t('auto.eea1694c', '每天') },
  { kind: 'interval', label: t('auto.100107ff', '每隔') },
];

/** 通用会话在项目下拉里用这个占位（存回主进程时转成 null）；Radix 的选项值不能是空串。 */
const GENERAL = 'general';

export function TaskDialog({
  task,
  projects,
  onClose,
  onSaved,
}: {
  /** 传 null 表示新建。 */
  task: TaskItem | null;
  projects: { id: string; name: string }[];
  onClose: () => void;
  onSaved: (task: TaskItem) => void;
}) {
  const [name, setName] = useState(task?.name ?? '');
  const [prompt, setPrompt] = useState(task?.prompt ?? '');
  const [kind, setKind] = useState<RepeatKind>(task?.schedule.kind ?? 'once');
  const [at, setAt] = useState(() =>
    toLocalInput(
      task?.schedule.kind === 'once'
        ? new Date(task.schedule.at)
        : new Date(Date.now() + 3_600_000),
    ),
  );
  const [time, setTime] = useState(task?.schedule.kind === 'daily' ? task.schedule.time : '09:00');
  const [every, setEvery] = useState(task?.schedule.kind === 'interval' ? task.schedule.every : 30);
  const [unit, setUnit] = useState<'minute' | 'hour'>(
    task?.schedule.kind === 'interval' ? task.schedule.unit : 'minute',
  );
  const [projectId, setProjectId] = useState(task?.projectId ?? GENERAL);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const buildSchedule = (): TaskSchedule | null => {
    if (kind === 'once') {
      const date = new Date(at);
      return Number.isNaN(date.getTime()) ? null : { kind: 'once', at: date.toISOString() };
    }
    if (kind === 'daily') return /^\d{2}:\d{2}$/.test(time) ? { kind: 'daily', time } : null;
    return { kind: 'interval', every, unit };
  };

  const submit = async () => {
    if (!name.trim()) return setError(t('auto.1f01b74c', '请输入任务名称'));
    if (!prompt.trim()) return setError(t('auto.673bfd28', '请输入提示词'));
    const schedule = buildSchedule();
    if (!schedule) return setError(t('auto.434c7efe', '请选择执行时间'));
    setBusy(true);
    setError(null);
    try {
      const saved = await window.tiAgent!.tasks.save({
        ...(task ? { id: task.id } : {}),
        name: name.trim(),
        prompt: prompt.trim(),
        schedule,
        projectId: projectId === GENERAL ? null : projectId,
      });
      onSaved(saved);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root onOpenChange={(next) => !next && !busy && onClose()} open>
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlay} />
        <Dialog.Content className={`${dialogPanel} max-w-lg`}>
          <Dialog.Title className="text-base font-semibold">
            {task ? t('auto.1f8732f1', '编辑任务') : t('auto.6bee2372', '新建任务')}
          </Dialog.Title>
          <Dialog.Description className="mt-1.5 text-xs leading-relaxed text-ink-3">
            {t(
              'auto.5697ae8f',
              '到点后应用会用当前模型建一条新会话，把提示词交给它执行；执行结果留在那条会话里。',
            )}
          </Dialog.Description>
          <div className="mt-4 grid gap-3">
            <Input
              aria-label={t('auto.2479560d', '任务名称')}
              maxLength={120}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('auto.9646a565', '任务名称，例如：整理今日要闻')}
              value={name}
            />
            <Textarea
              aria-label={t('auto.4b47dbae', '提示词')}
              className="min-h-28"
              maxLength={20000}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder={t('auto.c4d02b41', '到点后交给模型的正文')}
              value={prompt}
            />
            <div className="grid grid-cols-2 gap-2">
              <Select onValueChange={(value) => setKind(value as RepeatKind)} value={kind}>
                <SelectTrigger aria-label={t('auto.15a1d21d', '重复方式')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {repeatOptions().map((option) => (
                    <SelectItem key={option.kind} value={option.kind}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select onValueChange={(value) => setProjectId(value)} value={projectId}>
                <SelectTrigger aria-label={t('auto.b358d3e0', '所属项目')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={GENERAL}>{t('auto.a046f3f7', '通用会话')}</SelectItem>
                  {projects.map((project) => (
                    <SelectItem key={project.id} value={project.id}>
                      {project.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {kind === 'once' ? (
              <Input
                aria-label={t('auto.45e03e43', '执行时间')}
                onChange={(event) => setAt(event.target.value)}
                type="datetime-local"
                value={at}
              />
            ) : kind === 'daily' ? (
              <Input
                aria-label={t('auto.5c45d344', '每天几点')}
                onChange={(event) => setTime(event.target.value)}
                type="time"
                value={time}
              />
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <Input
                  aria-label={t('auto.815ed493', '间隔数量')}
                  min={1}
                  onChange={(event) => setEvery(Math.max(1, Number(event.target.value) || 1))}
                  type="number"
                  value={every}
                />
                <Select onValueChange={(value) => setUnit(value as 'minute' | 'hour')} value={unit}>
                  <SelectTrigger aria-label={t('auto.33360315', '间隔单位')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="minute">{t('auto.bd957bc4', '分钟')}</SelectItem>
                    <SelectItem value="hour">{t('auto.3b6fefc5', '小时')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            {error ? (
              <p className="text-xs text-red" role="alert">
                {error}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button disabled={busy} onClick={onClose} variant="ghost">
                {t('auto.2cd0f3be', '取消')}
              </Button>
              <Button disabled={busy} onClick={() => void submit()}>
                {busy ? t('auto.ff509c9b', '保存中…') : t('auto.a3030bf8', '保存')}
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
