// 工作区 CRUD 弹窗：新建项目/文件夹/文件、重命名、移动、移除。
// 弹窗只负责表单与 workspace:* 通道调用，「成功之后」的动作由接线方经回调接手。
import { useEffect, useState, type FormEvent } from 'react';
import { Dialog } from 'radix-ui';
import { Cloud, FolderOpen } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import type { WorkspaceEntry } from '../../shared/api';
import { parseRemoteNodeId } from '../../shared/remotes';
import { useNoteDrafts } from '../content/note/drafts';
import { updateEntry, type EntryAction } from './entry-actions';
import { errorText, useWorkspaceStore } from './store';
import { showToast } from '../app/toasts';
import { NewRemoteProjectDialog } from './remote/NewRemoteProjectDialog';
import { dialogOverlay, dialogPanel } from '../components/ui/motion';
import { cn } from '../lib/utils';
import { t } from '../app/i18n';

/** Radix Select 的 Item 不接受空串值，「我的内容」（根）用哨兵表示。 */
const ROOT_SELECT_VALUE = '__root__';

export interface EntryDialogRequest {
  action: EntryAction;
  id: string | null;
  /** note（新建文件）弹窗的正文预填：带正文时是「保存为笔记」，名称预填 .md。 */
  text?: string;
  /** link/move 打开时预选的目标位置。 */
  initialTarget?: string;
}

// promote/import/archive 由接线处直连 entry-actions，永不入弹窗。
/** 惰性求值：模块级常量在导入时定型，那时语言包还没从主进程加载。 */
const titles = (): Partial<Record<EntryDialogRequest['action'], string>> => ({
  folder: t('auto.84244abc', '新建文件夹'),
  project: t('auto.0e1a7040', '新建项目'),
  note: t('auto.6ddd1eac', '新建文件'),
  rename: t('auto.0d0cbac2', '重命名'),
  move: t('auto.f3d717f5', '移动到'),
  remove: t('auto.465ff8fd', '移除内容'),
});

/** 标签页与目录共用的条目标题解析。 */
export function titleOf(key: string): string {
  const { workspace } = useWorkspaceStore.getState();
  // 远端预览标签的 key 是「项目 id + 远端绝对路径」，条目树里没有它，标题取文件名。
  const remote = parseRemoteNodeId(key);
  if (remote) return remote.path.slice(remote.path.lastIndexOf('/') + 1);
  return (
    workspace.entries.find((e) => e.id === key)?.name ??
    useNoteDrafts.getState().drafts[key]?.content.title ??
    // 纯磁盘路径标签（Agent 刚产出的文件可能晚于镜像刷新）：镜像没有就直接取路径末段。
    (/[\\/]/.test(key)
      ? key.slice(Math.max(key.lastIndexOf('/'), key.lastIndexOf('\\')) + 1) || key
      : t('auto.cba1ec75', '资料'))
  );
}

export function EntryDialogs({
  request,
  onClose,
  onCreated,
  onRemoved,
  onOpenProject,
}: {
  request: EntryDialogRequest | null;
  /** 取消或成功提交后关闭；busy 期间不可关。 */
  onClose: () => void;
  /** create/link 成功后回调：打开新建文件、展开父级等由接线方决定。 */
  onCreated?: (entry: WorkspaceEntry) => void;
  /** remove 成功后回调仍存活的条目 id 集合；接线方据此清理标签与草稿、退出已删项目。 */
  onRemoved?: (liveIds: Set<string>) => void;
  /** 新建项目后打开（promote 的打开在 entry-actions.promoteEntry 回调）。 */
  onOpenProject?: (id: string) => void;
}) {
  const workspace = useWorkspaceStore((s) => s.workspace);
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  /** 远程向导：自带对话框与进行中状态，打开时让出外层弹窗（避免两层遮罩叠在一起）。 */
  const [wizard, setWizard] = useState(false);

  useEffect(() => {
    setName(
      request?.action === 'rename'
        ? (useWorkspaceStore.getState().workspace.entries.find((e) => e.id === request.id)?.name ??
            '')
        : request?.action === 'note' && request.text !== undefined
          ? t('auto.ae2711a7', '新笔记.md')
          : '',
    );
    setTarget(request?.initialTarget ?? '');
    setModalError(null);
  }, [request]);

  const pathName = (entry: WorkspaceEntry): string => {
    const names = [entry.name];
    let parent = workspace.entries.find((e) => e.id === entry.parentId);
    while (parent) {
      names.unshift(parent.name);
      parent = workspace.entries.find((e) => e.id === parent!.parentId);
    }
    return names.join(' / ');
  };

  /** 导入电脑上已有的文件夹作为项目：目录留在原处，成功后与新建项目走同一套后续动作。 */
  const importFolder = async () => {
    if (!window.tiAgent || busy) return;
    setBusy(true);
    setModalError(null);
    try {
      const created = await window.tiAgent.workspace.importProjectFolder();
      if (!created) return;
      await useWorkspaceStore.getState().refresh();
      onClose();
      onOpenProject?.(created.id);
      onCreated?.(created);
    } catch (error) {
      setModalError(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!request || !window.tiAgent || busy) return;
    if (request.action === 'promote' || request.action === 'import' || request.action === 'archive')
      return; // 类型上仍可能出现（壳的 openDialog 入参未收窄），但表单对它们没有意义。
    // 名称不能是空白：原先交给主进程的 zod 校验，界面上会印一段英文 JSON。
    const trimmed = name.trim();
    if (request.action !== 'move' && request.action !== 'remove' && !trimmed) {
      setModalError(t('auto.effa0033', '请输入名称'));
      return;
    }
    setBusy(true);
    setModalError(null);
    try {
      const api = window.tiAgent.workspace;
      let created: WorkspaceEntry | undefined;
      if (request.action === 'rename') await updateEntry(request.id!, { name: trimmed });
      else if (request.action === 'move')
        await updateEntry(request.id!, { parentId: target || null });
      else if (request.action === 'remove') {
        await api.remove(request.id!);
        const remaining = (await api.getState()).entries;
        onRemoved?.(new Set(remaining.map((e) => e.id)));
      } else if (
        request.action === 'folder' ||
        request.action === 'project' ||
        request.action === 'note'
      )
        created = await api.create({
          name: trimmed,
          parentId: request.id,
          kind: request.action === 'note' ? 'file' : request.action,
          text: request.text,
        });
      // 刷新失败不等于没建成功：东西已经建好了，关窗并把刷新问题说清楚，
      // 否则用户会再点一次「确定」，凭空多出一个「名字 (2)」。
      try {
        await useWorkspaceStore.getState().refresh();
      } catch (error) {
        showToast({
          variant: 'error',
          title: t('auto.c5c98561', '已创建，但列表刷新失败'),
          description: errorText(error),
        });
      }
      onClose();
      if (created) {
        if (created.kind === 'project') onOpenProject?.(created.id);
        onCreated?.(created);
      }
    } catch (error) {
      setModalError(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root
      open={request !== null && !wizard}
      onOpenChange={(value) => {
        if (!value && !busy) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlay} />
        <Dialog.Content className={cn(dialogPanel, 'max-w-md')}>
          <Dialog.Title className="text-base font-semibold">
            {request ? (titles()[request.action] ?? '') : ''}
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-xs text-ink-3">
            {request?.action === 'remove'
              ? workspace.entries.find((entry) => entry.id === request.id)?.kind === 'project'
                ? workspace.entries.find((entry) => entry.id === request.id)?.remoteId
                  ? t(
                      'auto.86798e0d',
                      '从 TI Agent 移除项目并删除其全部聊天记录；远端目录与文件保留。',
                    )
                  : t('auto.1d3b2e5b', '从 TI Agent 移除项目并删除其全部聊天记录；目录与文件保留。')
                : t('auto.42f28827', '将直接删除该文件或文件夹，不进回收站，删除后无法恢复。')
              : request?.action === 'note'
                ? t(
                    'auto.9676de64',
                    '文件名原样使用，笔记请以 .md 结尾；可用 / 写子路径，如 课程/第一周.md。',
                  )
                : request?.action === 'project'
                  ? t('auto.d18ff210', '新建空项目，或导入电脑上已有的文件夹。')
                  : t('auto.f468ac60', '按自己的主题组织内容。')}
          </Dialog.Description>
          <form onSubmit={(event) => void submit(event)} className="mt-4 grid gap-4">
            {request?.action === 'move' && (
              <div className="grid gap-2 text-13">
                <Select
                  onValueChange={(value) => setTarget(value === ROOT_SELECT_VALUE ? '' : value)}
                  value={target || ROOT_SELECT_VALUE}
                >
                  <SelectTrigger aria-label={t('auto.388a187b', '目标文件夹')} className="w-full">
                    <SelectValue placeholder={t('auto.682279bf', '选择项目')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ROOT_SELECT_VALUE}>
                      {t('auto.90c7cebe', '我的内容')}
                    </SelectItem>
                    {workspace.entries
                      .filter(
                        (e) =>
                          (e.kind === 'folder' || e.kind === 'project') && e.id !== request?.id,
                      )
                      .map((e) => (
                        <SelectItem key={e.id} value={e.id}>
                          {pathName(e)}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {request && !['move', 'remove'].includes(request.action) && (
              <label className="grid gap-2 text-13">
                {t('auto.d44e9b3d', '名称')}
                <Input
                  autoFocus
                  autoComplete="off"
                  type="text"
                  aria-label={t('auto.d44e9b3d', '名称')}
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
            )}
            {request?.action === 'project' && (
              <div className="grid gap-2">
                <div aria-hidden="true" className="flex items-center gap-3 text-xs">
                  <span className="h-px flex-1 bg-border" />
                  <span className="text-ink-3">{t('auto.a2123d69', '或')}</span>
                  <span className="h-px flex-1 bg-border" />
                </div>
                <Button
                  disabled={busy}
                  onClick={() => void importFolder()}
                  type="button"
                  variant="secondary"
                >
                  <FolderOpen />
                  {t('auto.9af43227', '导入已有文件夹')}
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => setWizard(true)}
                  type="button"
                  variant="secondary"
                >
                  <Cloud />
                  {t('auto.c95f6075', '新建远程项目')}
                </Button>
              </div>
            )}
            {modalError && (
              <p role="alert" className="text-xs [overflow-wrap:anywhere] text-red">
                {modalError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" disabled={busy} onClick={onClose}>
                {t('auto.2cd0f3be', '取消')}
              </Button>
              <Button
                type="submit"
                disabled={busy}
                variant={request?.action === 'remove' ? 'destructive' : undefined}
              >
                {busy
                  ? t('auto.d3d21191', '处理中…')
                  : request?.action === 'remove'
                    ? t('auto.6135d415', '移除')
                    : t('auto.fac2a67a', '确定')}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
      {/* 向导有自己的对话框：外层弹窗打开它时关闭，取消后回到新建项目。 */}
      <NewRemoteProjectDialog
        open={wizard}
        onClose={() => setWizard(false)}
        onImported={(entry) => {
          // 与「导入已有文件夹」同一套后续动作：刷新镜像已由向导完成。
          setWizard(false);
          onClose();
          onOpenProject?.(entry.id);
          onCreated?.(entry);
        }}
      />
    </Dialog.Root>
  );
}
