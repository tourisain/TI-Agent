import { useEffect, useState } from 'react';
import { Dialog } from 'radix-ui';
import { Pencil, Plus, Terminal, Trash2 } from 'lucide-react';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import type { ChatCommandView } from '../../../../shared/api';
import { SectionHeader } from '../SectionHeader';
import { SettingsGroup, SettingsGroupLabel } from '../SettingsGroup';
import { errorText } from '../../../workspace/store';
import { errorTitle, showToast } from '../../../app/toasts';
import { dialogOverlay, dialogPanel } from '../../../components/ui/motion';
import { cn } from '../../../lib/utils';
import { PackageCommandGroups } from './PackageResourceGroups';
import { t } from '../../../app/i18n';

type EditState = { mode: 'create' } | { mode: 'edit'; command: ChatCommandView } | null;

/** 设置 › 自定义指令：用户附加的全局指令（每次对话生效）+ 可复用的 / 指令模板。 */
export function CommandsSection() {
  const [commands, setCommands] = useState<ChatCommandView[] | null>(null);
  const [dialog, setDialog] = useState<EditState>(null);
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Instruction：null 表示尚未读到当前值；draft 为用户正在编辑的正文。
  const [instruction, setInstruction] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [instructionBusy, setInstructionBusy] = useState(false);
  const [instructionError, setInstructionError] = useState<string | null>(null);

  const refresh = () => {
    void window.tiAgent?.chat
      .listCommands()
      .then((views) => {
        setCommands(views);
        setConfirmId(null);
      })
      .catch((cause) => setError(errorText(cause)));
  };

  useEffect(refresh, []);

  useEffect(() => {
    void window.tiAgent?.settings
      .getInstruction()
      .then((text) => {
        setInstruction(text);
        setDraft(text);
      })
      .catch((cause) => setInstructionError(errorText(cause)));
  }, []);

  const saveInstruction = async () => {
    if (!window.tiAgent || instructionBusy || instruction === null) return;
    setInstructionBusy(true);
    try {
      const saved = await window.tiAgent.settings.setInstruction(draft);
      setInstruction(saved);
      setDraft(saved);
      showToast({ variant: 'success', title: t('auto.1bd91a7d', '已保存') });
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    } finally {
      setInstructionBusy(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.tiAgent) return;
    setBusy(true);
    try {
      await window.tiAgent.chat.deleteCommand(id);
      refresh();
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.delete, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-10">
      <SectionHeader title={t('auto.d4991789', '自定义指令')} />
      {!window.tiAgent ? (
        <p className="text-13 text-ink-3">{t('auto.c80e306c', '指令配置仅在桌面端可用。')}</p>
      ) : (
        <>
          <div className="grid gap-2" data-setting-id="instruction">
            <SettingsGroupLabel
              description={t('auto.e3285ae4', '随每次对话发送给模型，留空则不发送。')}
              title={t('auto.bd7724ff', '全局指令')}
            />
            <textarea
              aria-label={t('auto.bd7724ff', '全局指令')}
              className="min-h-24 rounded-control bg-field px-2.5 py-1.5 text-13 leading-relaxed text-ink shadow-hairline outline-none transition-[background-color,box-shadow] duration-150 placeholder:text-ink-3 focus-visible:bg-surface focus-visible:shadow-[0_0_0_1px_var(--bui-accent),0_0_0_3px_var(--bui-accent-tint)]"
              disabled={instruction === null || instructionBusy}
              maxLength={2000}
              onChange={(event) => {
                setDraft(event.target.value);
              }}
              placeholder={t(
                'auto.cc952b1b',
                '例如：回答先给结论再给依据，尽量简洁；涉及日期时使用北京时间。',
              )}
              rows={4}
              value={draft}
            />
            <div className="flex items-center justify-end gap-2">
              <Button
                disabled={instruction === null || instructionBusy || draft === instruction}
                onClick={() => void saveInstruction()}
                size="sm"
              >
                {instructionBusy ? t('auto.ff509c9b', '保存中…') : t('auto.a3030bf8', '保存')}
              </Button>
            </div>
            {instructionError && (
              <p className="text-xs text-red" role="alert">
                {instructionError}
              </p>
            )}
          </div>
          <div className="grid gap-2">
            <SettingsGroup
              action={
                <Button onClick={() => setDialog({ mode: 'create' })} size="sm" variant="secondary">
                  <Plus />
                  {t('auto.712cfd8d', '新建指令')}
                </Button>
              }
              description={t('auto.3b08559e', '输入 / 名称手动触发，仅该轮生效。')}
              title={t('auto.c813e695', '快捷指令')}
            >
              {commands !== null && commands.length === 0 && (
                <p className="py-3.5 text-13 text-ink-3">
                  {t('auto.dd62a126', '还没有自定义指令，例如「周报」：汇总本周日程与未读邮件。')}
                </p>
              )}
              {commands !== null && commands.length > 0 && (
                <ul className="grid">
                  {commands.map((command) => (
                    <li
                      className="flex items-center justify-between gap-4 border-b py-3 last:border-0"
                      key={command.id}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="grid size-8 shrink-0 place-items-center rounded-card bg-hover-2">
                          <Terminal className="size-4 text-ink-3" strokeWidth={1.8} />
                        </span>
                        <div className="grid min-w-0 gap-0.5">
                          <strong className="truncate text-13">/{command.name}</strong>
                          <span className="truncate text-xs text-ink-3" title={command.prompt}>
                            {command.prompt}
                          </span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Button
                          aria-label={t('auto.43478e8a', '编辑 {{0}}', { 0: command.name })}
                          onClick={() => setDialog({ mode: 'edit', command })}
                          size="icon-sm"
                          variant="ghost"
                        >
                          <Pencil />
                        </Button>
                        {confirmId === command.id ? (
                          <>
                            <Button
                              disabled={busy}
                              onClick={() => void remove(command.id)}
                              size="sm"
                              variant="destructive"
                            >
                              {t('auto.a3ea3c17', '确认删除')}
                            </Button>
                            <Button onClick={() => setConfirmId(null)} size="sm" variant="ghost">
                              {t('auto.2cd0f3be', '取消')}
                            </Button>
                          </>
                        ) : (
                          <Button
                            aria-label={t('auto.13620aeb', '删除 {{0}}', { 0: command.name })}
                            disabled={busy}
                            onClick={() => setConfirmId(command.id)}
                            size="icon-sm"
                            variant="ghost"
                          >
                            <Trash2 />
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </SettingsGroup>
            {error && (
              <p className="text-xs text-red" role="alert">
                {error}
              </p>
            )}
          </div>
          <PackageCommandGroups />
          {dialog && (
            <CommandFormDialog editing={dialog} onClose={() => setDialog(null)} onSaved={refresh} />
          )}
        </>
      )}
    </div>
  );
}

function CommandFormDialog({
  editing,
  onClose,
  onSaved,
}: {
  editing: Exclude<EditState, null>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(editing.mode === 'edit' ? editing.command.name : '');
  const [prompt, setPrompt] = useState(editing.mode === 'edit' ? editing.command.prompt : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (!window.tiAgent || busy) return;
    setBusy(true);
    setError(null);
    try {
      await window.tiAgent.chat.saveCommand({
        id: editing.mode === 'edit' ? editing.command.id : undefined,
        name,
        prompt,
      });
      onSaved();
      onClose();
    } catch (cause) {
      setError(errorText(cause));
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
            {editing.mode === 'create'
              ? t('auto.712cfd8d', '新建指令')
              : t('auto.84c03f8c', '编辑 /{{0}}', { 0: editing.command.name })}
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-xs leading-relaxed text-ink-3">
            {t(
              'auto.4246e982',
              '指令是可复用的提问模板。保存后在聊天输入框输入 /{{0}}{{1}}触发。',
              { 0: name || t('auto.d44e9b3d', '名称'), 1: ' ' },
            )}
          </Dialog.Description>
          <form
            className="mt-4 grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <label className="grid gap-2 text-13">
              {t('auto.d44e9b3d', '名称')}
              <div className="flex items-center gap-1">
                <span className="text-ink-3">/</span>
                <Input
                  autoComplete="off"
                  onChange={(event) => setName(event.target.value)}
                  placeholder={t('auto.949ded34', '周报')}
                  required
                  value={name}
                />
              </div>
            </label>
            <label className="grid gap-2 text-13">
              {t('auto.ba097333', '指令内容')}
              <textarea
                className="min-h-28 rounded-control bg-field px-2.5 py-1.5 text-13 text-ink shadow-hairline outline-none transition-[background-color,box-shadow] duration-150 placeholder:text-ink-3 focus-visible:bg-surface focus-visible:shadow-[0_0_0_1px_var(--bui-accent),0_0_0_3px_var(--bui-accent-tint)]"
                maxLength={2000}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder={t('auto.fd5fe2d7', '每周帮我汇总本周的日程、作业与未读邮件')}
                required
                rows={4}
                value={prompt}
              />
            </label>
            {error && (
              <p className="text-xs text-red" role="alert">
                {error}
              </p>
            )}
            <div className="flex items-center justify-end gap-2">
              <Button disabled={busy} onClick={onClose} variant="ghost">
                {t('auto.2cd0f3be', '取消')}
              </Button>
              <Button disabled={busy} type="submit">
                {busy ? t('auto.d3d21191', '处理中…') : t('auto.a3030bf8', '保存')}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
