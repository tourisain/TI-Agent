import { useState } from 'react';
import { Dialog } from 'radix-ui';
import { Button } from '../../../../components/ui/button';
import { Input } from '../../../../components/ui/input';
import { Textarea } from '../../../../components/ui/textarea';
import type { McpServerView } from '../../../../../shared/api';
import type { McpTransportType } from '../../../../../shared/capabilities';
import { errorText } from '../../../../workspace/store';
import { mcpUpdatePatch, parseMcpForm, presetToForm, MCP_PRESETS } from './mcp-logic';
import { dialogOverlay, dialogPanel } from '../../../../components/ui/motion';
import { cn } from '../../../../lib/utils';
import { t } from '../../../../app/i18n';

export type McpEditState = { mode: 'create' } | { mode: 'edit'; server: McpServerView } | null;

const codeAreaClass = 'min-h-20 resize-y py-2 font-mono text-xs';

/** MCP 添加/编辑共用表单：新建提交 addMcpServer；编辑提交部分补丁（command/args/env/url/token 留空保持原值，视图不携带现值）。 */
export function McpFormDialog({
  editing,
  onClose,
  onSaved,
}: {
  editing: Exclude<McpEditState, null>;
  onClose: () => void;
  /** 提交成功后回传主进程返回的最新服务器列表（含 connecting 中间态）。 */
  onSaved: (views: McpServerView[]) => void;
}) {
  const isEdit = editing.mode === 'edit';
  const [name, setName] = useState(isEdit ? editing.server.name : '');
  const [type, setType] = useState<McpTransportType>(isEdit ? editing.server.type : 'stdio');
  const [command, setCommand] = useState('');
  const [argsText, setArgsText] = useState('');
  const [envText, setEnvText] = useState('');
  const [url, setUrl] = useState(isEdit ? (editing.server.url ?? '') : '');
  // 令牌不回显：每次打开都是空的，留空 = 保持主进程存的那份。
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const tiAgent = window.tiAgent;
    if (!tiAgent || busy) return;
    // 先本地校验（名称/命令/地址/env 格式），失败保留输入就地报错；通道错误同样保留输入。
    const parsed = parseMcpForm(
      { name, type, command, argsText, envText, url, token },
      { create: !isEdit },
    );
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const views = isEdit
        ? await tiAgent.capability.updateMcpServer(editing.server.id, mcpUpdatePatch(parsed))
        : await tiAgent.capability.addMcpServer(parsed);
      onSaved(views);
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
            {isEdit
              ? t('auto.43478e8a', '编辑 {{0}}', { 0: editing.server.name })
              : t('auto.c5266198', '添加 MCP 服务器')}
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-xs leading-relaxed text-ink-3">
            {isEdit
              ? t(
                  'settings.mcpFormEditHint',
                  '修改名称或连接配置；留空的字段（命令、参数、环境变量、地址、令牌）保持原值不变（保存后会重连）。',
                )
              : t(
                  'settings.mcpFormCreateHint',
                  '以本地命令或远程地址接入 MCP 服务器，为 Agent 提供外部工具与资源；保存后自动连接。',
                )}
          </Dialog.Description>
          <form
            className="mt-4 grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <div
              aria-label={t('settings.mcpTransport', '传输方式')}
              className="flex flex-wrap gap-2"
              role="radiogroup"
            >
              {(['stdio', 'http'] as const).map((id) => (
                <Button
                  aria-pressed={type === id}
                  key={id}
                  onClick={() => setType(id)}
                  size="sm"
                  type="button"
                  variant={type === id ? 'default' : 'outline'}
                >
                  {id === 'stdio'
                    ? t('settings.mcpTransportStdio', '本地命令')
                    : t('settings.mcpTransportHttp', '远程地址')}
                </Button>
              ))}
            </div>
            {!isEdit && type === 'stdio' && (
              <div className="grid gap-2">
                <span className="text-xs text-ink-3">
                  {t('auto.349462fd', '常用预置（点一下自动填好，再按需改）：')}
                </span>
                <div className="flex flex-wrap gap-2">
                  {MCP_PRESETS().map((preset) => (
                    <Button
                      key={preset.id}
                      onClick={() => {
                        const form = presetToForm(preset);
                        setName(form.name);
                        setCommand(form.command);
                        setArgsText(form.argsText);
                        setEnvText(form.envText);
                        setError(null);
                      }}
                      size="sm"
                      title={preset.requires}
                      type="button"
                      variant="outline"
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>
                <span className="text-xs leading-relaxed text-ink-3">
                  {MCP_PRESETS()
                    .map((preset) => `${preset.label}：${preset.requires}`)
                    .join('；')}
                  。
                </span>
              </div>
            )}
            <label className="grid gap-2 text-13">
              {t('auto.d44e9b3d', '名称')}
              <Input
                autoComplete="off"
                onChange={(event) => setName(event.target.value)}
                placeholder="weather"
                required
                value={name}
              />
            </label>
            {type === 'stdio' ? (
              <>
                <label className="grid gap-2 text-13">
                  command
                  <Input
                    autoComplete="off"
                    onChange={(event) => setCommand(event.target.value)}
                    placeholder={isEdit ? t('auto.32603481', '留空保持不变') : 'npx'}
                    required={!isEdit}
                    spellCheck={false}
                    value={command}
                  />
                </label>
                <label className="grid gap-2 text-13">
                  {t('auto.f89a77d0', '参数（每行一个）')}
                  <Textarea
                    className={codeAreaClass}
                    onChange={(event) => setArgsText(event.target.value)}
                    placeholder={'-y\n@modelcontextprotocol/server-weather'}
                    rows={3}
                    spellCheck={false}
                    value={argsText}
                  />
                </label>
                <label className="grid gap-2 text-13">
                  {t('auto.4c47bd79', '环境变量（每行 KEY=VALUE）')}
                  <Textarea
                    className={codeAreaClass}
                    onChange={(event) => setEnvText(event.target.value)}
                    placeholder={'WEATHER_API_KEY=…'}
                    rows={3}
                    spellCheck={false}
                    value={envText}
                  />
                  <span className="text-xs leading-relaxed text-ink-3">
                    {t(
                      'auto.728e4e09',
                      '子进程默认继承 TI Agent 进程的环境变量；env 值将以明文保存在本地数据库中。',
                    )}
                  </span>
                </label>
              </>
            ) : (
              <>
                <label className="grid gap-2 text-13">
                  {t('settings.mcpUrl', '地址（https://…）')}
                  <Input
                    autoComplete="off"
                    onChange={(event) => setUrl(event.target.value)}
                    placeholder="https://example.com/mcp"
                    required={!isEdit}
                    spellCheck={false}
                    value={url}
                  />
                  <span className="text-xs leading-relaxed text-ink-3">
                    {t(
                      'settings.mcpUrlHint',
                      '远程地址必须用 https；本机回环地址（127.0.0.1、localhost）可以用 http。',
                    )}
                  </span>
                </label>
                <label className="grid gap-2 text-13">
                  {t('settings.mcpToken', '令牌（可选，Bearer）')}
                  <Input
                    autoComplete="off"
                    onChange={(event) => setToken(event.target.value)}
                    placeholder={isEdit ? t('auto.32603481', '留空保持不变') : 'Bearer …'}
                    spellCheck={false}
                    type="password"
                    value={token}
                  />
                  <span className="text-xs leading-relaxed text-ink-3">
                    {t(
                      'settings.mcpTokenHint',
                      '令牌会加密保存在本机，不会回显；编辑时留空表示保持原值不变。',
                    )}
                  </span>
                </label>
              </>
            )}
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
