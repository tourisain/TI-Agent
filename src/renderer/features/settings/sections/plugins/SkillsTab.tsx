import { useEffect, useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import {
  Cloud,
  CloudUpload,
  FileText,
  FolderOpen,
  LoaderCircle,
  Pencil,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import type { SkillOrigin, SkillView, WorkspaceEntry } from '../../../../../shared/api';
import type { PythonRuntimeView, RemoteSkillUpload } from '../../../../../shared/capabilities';
import { Button } from '../../../../components/ui/button';
import { Textarea } from '../../../../components/ui/textarea';
import { DownloadProgressRow } from '../../../../components/download-progress';
import { Switch } from '@/components/ui/beautifului/atoms/Switch';
import { SegmentedControl } from '@/components/ui/beautifului/atoms/SegmentedControl';
import { errorText, useWorkspaceStore } from '../../../../workspace/store';
import { errorTitle, showToast } from '../../../../app/toasts';
import { cn } from '../../../../lib/utils';
import { dialogOverlay, dialogPanel } from '../../../../components/ui/motion';
import { SectionHeader } from '../../SectionHeader';
import { SettingsGroup } from '../../SettingsGroup';
import { t } from '../../../../app/i18n';

const ORIGINS = ['builtin', 'user', 'package', 'project'] as const;
/** 惰性求值：模块级常量在导入时定型，那时语言包还没从主进程加载。 */
const originLabels = (): Record<SkillOrigin, string> => ({
  builtin: t('auto.95e35aab', '内置'),
  user: t('auto.8a94c4a1', '本机'),
  package: 'Pi Packages',
  project: t('auto.79f326be', '项目'),
});
/** 惰性求值：模块级常量在导入时定型，那时语言包还没从主进程加载。 */
const filterLabels = (): Record<'all' | SkillOrigin, string> => ({
  all: t('auto.5c55a679', '全部'),
  ...originLabels(),
});
/** 惰性求值：模块级常量在导入时定型，那时语言包还没从主进程加载。 */
const originDescriptions = (): Record<SkillOrigin, string> => ({
  builtin: t('auto.4908f06a', '随 TI Agent 安装，写在 ~/.ti-agent/skills'),
  user: t('auto.22a3d111', '~/.ti-agent/skills 与 ~/.agents/skills 里你自己放的'),
  package: 'Pi Package',
  project: t('auto.99b8dbfa', '项目里的 .agents/skills、.pi/skills 与 .agent/skills'),
});

interface SkillGroup {
  key: string;
  origin: SkillOrigin;
  title: string;
  items: SkillView[];
}

/** 内置、本机各一组；每个包、每个项目各一组。组的顺序按来处，组内保持主进程给的顺序。 */
function groupSkills(skills: SkillView[]): SkillGroup[] {
  const groups: SkillGroup[] = [];
  for (const skill of skills) {
    const key = skill.group ? `${skill.origin}:${skill.group.id}` : skill.origin;
    let group = groups.find((item) => item.key === key);
    if (!group) {
      group = {
        key,
        origin: skill.origin,
        title:
          skill.group?.label ??
          (skill.origin === 'builtin'
            ? t('auto.4a6775d5', 'TI Agent 内置')
            : t('auto.8a94c4a1', '本机')),
        items: [],
      };
      groups.push(group);
    }
    group.items.push(skill);
  }
  return groups.sort((left, right) => ORIGINS.indexOf(left.origin) - ORIGINS.indexOf(right.origin));
}

/** 目标已存在时主进程拒绝的固定前缀：据此把冲突转成覆盖确认，而不是错误。
 *  前缀由主进程抛出（src/main/remotes/context.ts），是识别用的标记，不能翻译。 */
const REMOTE_EXISTS_PREFIX = '远端已存在：';

/** 可作上传目标的远端项目：path 是远端 POSIX 根目录，本地没有对应文件。 */
const remoteProjectsOf = (entries: WorkspaceEntry[]) =>
  entries.filter(
    (entry): entry is WorkspaceEntry & { path: string } =>
      entry.kind === 'project' && !!entry.remoteId && !!entry.path,
  );

/** 设置 › Skills：内置、本机目录、Pi package 与每个本地项目的技能，分组列出并逐个启停。 */
export function SkillsTab() {
  // null 表示尚未读到列表，避免闪烁出错误的空态。
  const [skills, setSkills] = useState<SkillView[] | null>(null);
  // 内置 Python 运行时：null 表示还没读到状态。
  const [python, setPython] = useState<PythonRuntimeView | null>(null);
  const [pythonBusy, setPythonBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [installing, setInstalling] = useState(false);
  const cancelRequested = useRef(false);
  const [error, setError] = useState<string | null>(null);
  // 按来处过滤：全部 / 内置 / 本机 / Pi Packages / 项目（只列有内容的来处）。
  const [filter, setFilter] = useState<'all' | SkillOrigin>('all');
  const [viewing, setViewing] = useState<SkillView | null>(null);
  const [editing, setEditing] = useState<SkillView | null>(null);
  const [uploading, setUploading] = useState<SkillView | null>(null);

  const refresh = () => {
    void window.tiAgent?.capability
      .listSkills()
      .then(setSkills)
      .catch((cause) => setError(errorText(cause)));
  };

  const refreshPython = () => {
    void window.tiAgent?.capability
      .pythonRuntime()
      .then(setPython)
      .catch(() => {});
  };

  useEffect(() => {
    refresh();
    refreshPython();
  }, []);

  const dependencyInstalling =
    installing || skills?.some((skill) => skill.dependency?.status === 'installing');
  useEffect(() => {
    if (!dependencyInstalling) return;
    const timer = window.setInterval(refresh, 1000);
    return () => window.clearInterval(timer);
  }, [dependencyInstalling]);

  const install = async (skill: SkillView) => {
    if (!window.tiAgent || installing) return;
    cancelRequested.current = false;
    setInstalling(true);
    try {
      setSkills(await window.tiAgent.capability.installSkillDependencies(skill.name));
    } catch (cause) {
      refresh();
      if (!cancelRequested.current)
        showToast({
          variant: 'error',
          title: t('auto.066e1d0b', '组件安装未完成'),
          description: errorText(cause),
        });
    } finally {
      setInstalling(false);
    }
  };

  // 恢复默认：把应用内的内置版本写回去，撤掉「用户改过」。
  const restoreDefault = async (skill: SkillView) => {
    if (!window.tiAgent) return;
    try {
      setSkills(await window.tiAgent.capability.restoreSkill(skill.name));
      showToast({ variant: 'success', title: t('skillsEdit.restored', '已恢复默认') });
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    }
  };

  const cancelInstallation = async (name: string) => {
    cancelRequested.current = true;
    try {
      await window.tiAgent?.capability.cancelSkillInstallation(name);
    } catch (cause) {
      cancelRequested.current = false;
      showToast({ variant: 'error', title: errorTitle.cancel, description: errorText(cause) });
    }
  };

  // 内置 Python：装好后终端与 Agent 的 bash 里都能直接跑 python。
  const installPython = async () => {
    if (!window.tiAgent || pythonBusy) return;
    setPythonBusy(true);
    try {
      setPython(await window.tiAgent.capability.installPythonRuntime());
    } catch (cause) {
      showToast({
        variant: 'error',
        title: t('auto.f366cef3', 'Python 运行时安装未完成'),
        description: errorText(cause),
      });
    } finally {
      setPythonBusy(false);
    }
  };

  const copyPythonPath = () => {
    if (!python?.path) return;
    void navigator.clipboard.writeText(python.path).then(
      () => showToast({ variant: 'success', title: t('auto.9289d11b', '已复制 Python 路径') }),
      (cause: unknown) =>
        showToast({ variant: 'error', title: errorTitle.copy, description: errorText(cause) }),
    );
  };

  // 即时保存 + 失败回滚（与通知/工作区页签一致）。
  const toggle = async (skill: SkillView, next: boolean) => {
    if (!window.tiAgent || busy) return;
    setBusy(true);
    const previous = skills;
    setSkills(
      (previous ?? []).map((item) => (item.id === skill.id ? { ...item, enabled: next } : item)),
    );
    try {
      setSkills(await window.tiAgent.capability.setSkillEnabled(skill.id, next));
    } catch (cause) {
      setSkills(previous);
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  // 目录可能已被删除，reveal 失败要经 toast 提示。
  const reveal = (skill: SkillView) => {
    void window.tiAgent?.capability.revealSkill(skill.id).catch((cause) =>
      showToast({
        variant: 'error',
        title: t('auto.8516fac2', '打开所在位置失败'),
        description: errorText(cause),
      }),
    );
  };

  if (!window.tiAgent) {
    return (
      <div className="grid gap-10">
        <SectionHeader title="Skills" />
        <p className="text-13 text-ink-3">{t('auto.fc8c5e4e', 'Skills 仅在桌面端可用。')}</p>
      </div>
    );
  }

  const origins = ORIGINS.filter((origin) => skills?.some((skill) => skill.origin === origin));
  const visible = (skills ?? []).filter((skill) => filter === 'all' || skill.origin === filter);
  const groups = groupSkills(visible);

  return (
    <div className="grid gap-10">
      <SectionHeader
        action={
          <Button
            aria-label={t('auto.4f5b0e56', '刷新技能列表')}
            onClick={refresh}
            size="icon-sm"
            variant="ghost"
          >
            <RefreshCw />
          </Button>
        }
        title="Skills"
      />
      {skills !== null && skills.length > 0 && (
        <div className="flex items-center justify-between gap-4">
          <SegmentedControl
            labels={filterLabels()}
            onChange={setFilter}
            options={['all', ...origins]}
            value={filter}
          />
          <span className="text-xs tabular-nums text-ink-3">
            {t('auto.b8ec6866', '{{0}} 项', { 0: visible.length })}
          </span>
        </div>
      )}
      <SettingsGroup title={t('auto.60ca90a2', 'Python 运行时')}>
        <div className="flex items-center justify-between gap-4 border-b py-3 last:border-0">
          <div className="grid min-w-0 gap-0.5">
            <strong className="text-13">{python ? `Python ${python.version}` : 'Python'}</strong>
            <span className="truncate font-mono text-xs text-ink-3" title={python?.path}>
              {python?.ready ? python.path : t('auto.156219e3', '未安装')}
            </span>
            <span className="text-xs text-ink-3">
              {t(
                'auto.f833815d',
                '装好后 python 命令在终端与 Agent 的 bash 里都能用；文档解析组件用的也是它。',
              )}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {python?.ready ? (
              <Button
                aria-label={t('auto.49cd156f', '复制 Python 路径')}
                onClick={copyPythonPath}
                size="sm"
                variant="ghost"
              >
                {t('auto.b97c49ac', '复制路径')}
              </Button>
            ) : (
              <Button disabled={pythonBusy} onClick={() => void installPython()} size="sm">
                {pythonBusy ? t('auto.19658d9f', '安装中…') : t('auto.e8f88f51', '安装')}
              </Button>
            )}
          </div>
        </div>
      </SettingsGroup>
      {skills !== null && skills.length === 0 && (
        <SettingsGroup>
          <div className="grid gap-1 py-3.5">
            <span className="text-13 font-medium text-ink">
              {t('auto.83c58a82', '还没有发现 Skill')}
            </span>
            <span className="text-xs leading-relaxed text-ink-3">
              {t(
                'auto.8b9dee9a',
                '在用户主目录的 .ti-agent/skills 或 .agents/skills，或项目里的 .agents/skills、.agent/skills 放入包含 SKILL.md 的子文件夹（frontmatter 带 name 与 description），回到此页刷新。',
              )}
            </span>
          </div>
        </SettingsGroup>
      )}
      {skills !== null && skills.length > 0 && visible.length === 0 && (
        <SettingsGroup>
          <p className="py-3.5 text-13 text-ink-3">{t('auto.df9c53f9', '该范围下没有 Skill。')}</p>
        </SettingsGroup>
      )}
      {groups.map((group) => (
        <SettingsGroup
          description={originDescriptions()[group.origin]}
          key={group.key}
          title={group.title}
        >
          <ul className="grid">
            {group.items.map((skill) => (
              <li
                className="flex items-center justify-between gap-4 border-b py-3 last:border-0"
                key={skill.id}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    aria-hidden="true"
                    className="grid size-8 shrink-0 place-items-center rounded-card bg-hover-2 text-13 font-medium uppercase text-ink-2"
                  >
                    {skill.name.charAt(0)}
                  </span>
                  <div className="grid min-w-0 gap-0.5">
                    <strong className="truncate text-13">{skill.name}</strong>
                    <span className="truncate text-xs text-ink-3" title={skill.description}>
                      {skill.description || t('auto.0042f188', '（无描述）')}
                    </span>
                    <span className="truncate font-mono text-xs text-ink-3" title={skill.path}>
                      {skill.path}
                    </span>
                    {skill.lockedReason && (
                      <span className="text-xs text-ink-3">{skill.lockedReason}</span>
                    )}
                    {skill.warning && <span className="text-xs text-ink-3">{skill.warning}</span>}
                    {skill.dependency &&
                      skill.dependency.status !== 'ready' &&
                      (skill.dependency.status === 'error' ? (
                        <span
                          className="truncate text-xs text-red"
                          role="status"
                          title={skill.dependency.error}
                        >
                          {skill.dependency.error ?? t('auto.a768ca56', '组件安装失败')}
                        </span>
                      ) : (
                        <span className="text-xs text-ink-3" role="status">
                          {skill.dependency.phase ?? t('auto.a8574a25', '需要安装文档解析组件')}
                        </span>
                      ))}
                    {skill.dependency?.status === 'installing' && skill.dependency.total ? (
                      <DownloadProgressRow
                        barClassName="w-16 md:w-40"
                        label={t('auto.56bba40d', '{{0}} 组件下载进度', { 0: skill.name })}
                        received={skill.dependency.received ?? 0}
                        total={skill.dependency.total}
                      />
                    ) : null}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    aria-label={t('auto.63e2577d', '查看 {{0}}', { 0: skill.name })}
                    onClick={() => setViewing(skill)}
                    size="icon-sm"
                    title={t('auto.e4000bbd', '查看 SKILL.md')}
                    variant="ghost"
                  >
                    <FileText />
                  </Button>
                  <Button
                    aria-label={t('skillsEdit.edit', '编辑 {{0}}', { 0: skill.name })}
                    onClick={() => setEditing(skill)}
                    size="icon-sm"
                    title={t('skillsEdit.editTitle', '编辑 SKILL.md')}
                    variant="ghost"
                  >
                    <Pencil />
                  </Button>
                  {skill.userEdited && (
                    <Button
                      aria-label={t('skillsEdit.restore', '恢复 {{0}} 的默认内容', {
                        0: skill.name,
                      })}
                      onClick={() => void restoreDefault(skill)}
                      size="icon-sm"
                      title={t('skillsEdit.restoreTitle', '恢复默认')}
                      variant="ghost"
                    >
                      <RotateCcw />
                    </Button>
                  )}
                  <Button
                    aria-label={t('auto.af1dd141', '打开 {{0}} 所在位置', { 0: skill.name })}
                    onClick={() => reveal(skill)}
                    size="icon-sm"
                    title={t('auto.59389c27', '打开所在位置')}
                    variant="ghost"
                  >
                    <FolderOpen />
                  </Button>
                  <Button
                    aria-label={t('auto.0a10d6cd', '上传 {{0}} 到远端项目', { 0: skill.name })}
                    disabled={!!skill.dependency}
                    onClick={() => setUploading(skill)}
                    size="icon-sm"
                    title={
                      skill.dependency
                        ? t('auto.21e1a14e', '此组件仅在本机使用')
                        : t('auto.9495198b', '上传到远端项目')
                    }
                    variant="ghost"
                  >
                    <CloudUpload />
                  </Button>
                  {skill.dependency && skill.dependency.status !== 'ready' ? (
                    skill.dependency.status === 'installing' || installing ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void cancelInstallation(skill.name)}
                      >
                        {t('auto.191a09e3', '取消安装')}
                      </Button>
                    ) : (
                      <Button size="sm" onClick={() => void install(skill)}>
                        {skill.dependency.status === 'error'
                          ? t('auto.a6884839', '重试安装')
                          : t('auto.a8ef0dcc', '安装并启用')}
                      </Button>
                    )
                  ) : (
                    <Switch
                      checked={skill.enabled}
                      disabled={busy || !!skill.lockedReason}
                      label={t('auto.fc8feec0', '启用 {{0}}', { 0: skill.name })}
                      onChange={(next) => void toggle(skill, next)}
                    />
                  )}
                </div>
              </li>
            ))}
          </ul>
        </SettingsGroup>
      ))}
      {error && (
        <p className="text-xs text-red" role="alert">
          {error}
        </p>
      )}
      {viewing && (
        <SkillContentView
          onClose={() => setViewing(null)}
          onReveal={() => reveal(viewing)}
          skill={viewing}
        />
      )}
      {uploading && <SkillUploadDialog onClose={() => setUploading(null)} skill={uploading} />}
      {editing && (
        <SkillEditDialog
          onClose={() => setEditing(null)}
          onSaved={(next) => setSkills(next)}
          skill={editing}
        />
      )}
    </div>
  );
}

/** SKILL.md 内容查看：渲染端传清单里的 id，主进程只读清单里有的路径。 */
function SkillContentView({
  onClose,
  onReveal,
  skill,
}: {
  onClose: () => void;
  onReveal: () => void;
  skill: SkillView;
}) {
  // null 表示正在读取；读取失败时展示错误并保留关闭入口。
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void window.tiAgent?.capability
      .readSkill(skill.id)
      .then(setContent)
      .catch((cause) => setError(errorText(cause)));
  }, [skill.id]);

  return (
    <Dialog.Root
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open
    >
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlay} />
        <Dialog.Content
          className={cn(
            dialogPanel,
            'grid max-h-[85vh] max-w-2xl grid-rows-[auto_auto_minmax(0,1fr)_auto] overflow-y-auto',
          )}
        >
          <Dialog.Title className="text-base font-semibold">{skill.name}</Dialog.Title>
          <Dialog.Description
            className="mt-1 truncate font-mono text-xs text-ink-3"
            title={skill.path}
          >
            {skill.path}
          </Dialog.Description>
          <div className="mt-3 min-h-32 overflow-y-auto rounded-card bg-inset p-3">
            {content === null && !error ? (
              <p className="flex items-center gap-2 text-xs text-ink-3" role="status">
                <LoaderCircle className="size-4 animate-spin" />
                {t('auto.86b6d0d6', '正在读取…')}
              </p>
            ) : (
              <pre className="font-mono text-xs leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap text-ink-2">
                {content}
              </pre>
            )}
            {error && (
              <p className="text-xs text-red" role="alert">
                {error}
              </p>
            )}
          </div>
          <div className="mt-3 flex items-center justify-end gap-2">
            <Button onClick={onReveal} size="sm" variant="ghost">
              <FolderOpen />
              {t('auto.59389c27', '打开所在位置')}
            </Button>
            <Button onClick={onClose} size="sm" variant="secondary">
              {t('auto.3fd47edc', '关闭')}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** 上传 Skill 到远端项目：目标取自工作区里的远端项目，同名冲突时二次确认覆盖。 */
function SkillUploadDialog({ onClose, skill }: { onClose: () => void; skill: SkillView }) {
  const projects = remoteProjectsOf(useWorkspaceStore((state) => state.workspace.entries));
  const [projectId, setProjectId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // true 表示远端已有同名技能：显示覆盖确认，点「覆盖」才用 overwrite=true 重试。
  const [conflict, setConflict] = useState(false);
  const [uploaded, setUploaded] = useState<RemoteSkillUpload | null>(null);
  const project = projects.find((entry) => entry.id === projectId);

  const upload = async (overwrite: boolean) => {
    const tiAgent = window.tiAgent;
    if (!tiAgent || busy || !project) return;
    setBusy(true);
    try {
      setUploaded(await tiAgent.capability.uploadSkillToRemote(skill.id, project.path, overwrite));
      setConflict(false);
    } catch (cause) {
      const message = errorText(cause);
      const exists = message.startsWith(REMOTE_EXISTS_PREFIX);
      setConflict(exists);
      if (!exists)
        showToast({
          variant: 'error',
          title: t('auto.219481a6', '上传失败'),
          description: message,
        });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root onOpenChange={(open) => !open && !busy && onClose()} open>
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlay} />
        <Dialog.Content className={cn(dialogPanel, 'max-h-[85vh] max-w-md overflow-y-auto')}>
          <Dialog.Title className="text-base font-semibold">
            {t('auto.9495198b', '上传到远端项目')}
          </Dialog.Title>
          <Dialog.Description className="mt-1 text-xs leading-relaxed text-ink-3">
            {t(
              'auto.c514c6e2',
              '把技能 {{0}} 的目录（含附属文件）上传到远端项目的 .ti-agent/skills/{{1}}/，远端会话即可使用。',
              { 0: skill.name, 1: skill.name },
            )}
          </Dialog.Description>
          {uploaded ? (
            <p className="mt-4 text-xs [overflow-wrap:anywhere] text-ink-2" role="status">
              {t('auto.640b5fd4', '已上传 {{0}} 个文件到 {{1}}', {
                0: uploaded.files,
                1: uploaded.path,
              })}
            </p>
          ) : projects.length === 0 ? (
            <p className="mt-4 text-xs text-ink-3">{t('auto.0ece6612', '还没有远端项目。')}</p>
          ) : (
            <ul className="mt-4 grid gap-1">
              {projects.map((entry) => (
                <li key={entry.id}>
                  <button
                    aria-pressed={entry.id === projectId}
                    className={cn(
                      'flex w-full min-w-0 items-center gap-2.5 rounded-control border px-3 py-2 text-left transition-colors duration-150 disabled:opacity-50',
                      entry.id === projectId
                        ? 'border-line-strong bg-hover-2'
                        : 'border-line hover:bg-hover',
                    )}
                    disabled={busy}
                    onClick={() => {
                      setProjectId(entry.id);
                      setConflict(false);
                    }}
                    type="button"
                  >
                    <Cloud className="size-4 shrink-0 text-ink-3" strokeWidth={1.8} />
                    <span className="grid min-w-0">
                      <span className="truncate text-13 text-ink">{entry.name}</span>
                      <span className="truncate font-mono text-xs text-ink-3" title={entry.path}>
                        {entry.path}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 flex items-center justify-end gap-2">
            {conflict && !uploaded && (
              <span className="mr-auto text-xs text-ink-2">
                {t('auto.ba4724f4', '远端已有同名技能，覆盖吗？')}
              </span>
            )}
            {!uploaded &&
              (conflict ? (
                <Button
                  disabled={busy}
                  onClick={() => void upload(true)}
                  size="sm"
                  variant="destructive"
                >
                  {t('auto.4ce4c98e', '覆盖')}
                </Button>
              ) : (
                <Button disabled={busy || !project} onClick={() => void upload(false)} size="sm">
                  {busy && <LoaderCircle className="animate-spin" />}
                  {busy ? t('auto.ce1c9d61', '上传中…') : t('auto.9e07e3c0', '上传')}
                </Button>
              ))}
            <Button disabled={busy} onClick={onClose} size="sm" variant="ghost">
              {t('auto.3fd47edc', '关闭')}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** SKILL.md 编辑：只改全局技能目录里的 SKILL.md；内置技能改过就不再被内置版本盖回去。 */
function SkillEditDialog({
  onClose,
  onSaved,
  skill,
}: {
  onClose: () => void;
  onSaved: (skills: SkillView[]) => void;
  skill: SkillView;
}) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void window.tiAgent?.capability
      .readSkill(skill.id)
      .then(setText)
      .catch((cause) => setError(errorText(cause)));
  }, [skill.id]);

  const save = async () => {
    if (!window.tiAgent || text === null || busy) return;
    setBusy(true);
    try {
      onSaved(await window.tiAgent.capability.writeSkill(skill.id, text));
      showToast({ variant: 'success', title: t('skillsEdit.saved', '已保存') });
      onClose();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open
    >
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlay} />
        <Dialog.Content className={cn(dialogPanel, 'max-w-3xl')}>
          <Dialog.Title className="text-base font-semibold">
            {t('skillsEdit.title', '编辑 {{0}}', { 0: skill.name })}
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-13 leading-relaxed text-ink-3">
            {skill.origin === 'builtin'
              ? t(
                  'skillsEdit.builtinHint',
                  '改过的内置技能不会再被应用内的版本盖回去；想还原用「恢复默认」。',
                )
              : t('skillsEdit.userHint', '保存后立刻生效，下一轮对话就用这一份。')}
          </Dialog.Description>
          {text === null ? (
            <p className="mt-3 text-13 text-ink-3">{t('skillsEdit.loading', '正在读取…')}</p>
          ) : (
            <Textarea
              className="mt-3 min-h-96 font-mono text-xs"
              onChange={(event) => setText(event.target.value)}
              value={text}
            />
          )}
          {error && (
            <p className="mt-2 text-xs text-red" role="alert">
              {error}
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <Button onClick={onClose} variant="secondary">
              {t('skillsEdit.cancel', '取消')}
            </Button>
            <Button disabled={busy || text === null} onClick={() => void save()}>
              {t('skillsEdit.save', '保存')}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
