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

type RepeatKind = TaskSchedule['kind'];

const repeatOptions: { kind: RepeatKind; label: string }[] = [
  { kind: 'once', label: '一次' },
  { kind: 'daily', label: '每天' },
  { kind: 'interval', label: '每隔' },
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
    if (!name.trim()) return setError('请输入任务名称');
    if (!prompt.trim()) return setError('请输入提示词');
    const schedule = buildSchedule();
    if (!schedule) return setError('请选择执行时间');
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
            {task ? '编辑任务' : '新建任务'}
          </Dialog.Title>
          <Dialog.Description className="mt-1.5 text-xs leading-relaxed text-ink-3">
            到点后应用会用当前模型建一条新会话，把提示词交给它执行；执行结果留在那条会话里。
          </Dialog.Description>
          <div className="mt-4 grid gap-3">
            <Input
              aria-label="任务名称"
              maxLength={120}
              onChange={(event) => setName(event.target.value)}
              placeholder="任务名称，例如：整理今日要闻"
              value={name}
            />
            <Textarea
              aria-label="提示词"
              className="min-h-28"
              maxLength={20000}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="到点后交给模型的正文"
              value={prompt}
            />
            <div className="grid grid-cols-2 gap-2">
              <Select onValueChange={(value) => setKind(value as RepeatKind)} value={kind}>
                <SelectTrigger aria-label="重复方式">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {repeatOptions.map((option) => (
                    <SelectItem key={option.kind} value={option.kind}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select onValueChange={(value) => setProjectId(value)} value={projectId}>
                <SelectTrigger aria-label="所属项目">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={GENERAL}>通用会话</SelectItem>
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
                aria-label="执行时间"
                onChange={(event) => setAt(event.target.value)}
                type="datetime-local"
                value={at}
              />
            ) : kind === 'daily' ? (
              <Input
                aria-label="每天几点"
                onChange={(event) => setTime(event.target.value)}
                type="time"
                value={time}
              />
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <Input
                  aria-label="间隔数量"
                  min={1}
                  onChange={(event) => setEvery(Math.max(1, Number(event.target.value) || 1))}
                  type="number"
                  value={every}
                />
                <Select onValueChange={(value) => setUnit(value as 'minute' | 'hour')} value={unit}>
                  <SelectTrigger aria-label="间隔单位">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="minute">分钟</SelectItem>
                    <SelectItem value="hour">小时</SelectItem>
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
                取消
              </Button>
              <Button disabled={busy} onClick={() => void submit()}>
                {busy ? '保存中…' : '保存'}
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
