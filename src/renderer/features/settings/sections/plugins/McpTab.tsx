import { useEffect, useRef, useState } from 'react';
import { AlertDialog } from 'radix-ui';
import { LoaderCircle, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { McpRegistryEntry, McpServerView } from '../../../../../shared/api';
import { Button } from '../../../../components/ui/button';
import { Input } from '../../../../components/ui/input';
import { Switch } from '@/components/ui/beautifului/atoms/Switch';
import { cn } from '../../../../lib/utils';
import { errorText } from '../../../../workspace/store';
import { errorTitle, showToast } from '../../../../app/toasts';
import { SectionHeader } from '../../SectionHeader';
import { SettingsGroup } from '../../SettingsGroup';
import { mcpStatusBadge, registryEntryConfig } from './mcp-logic';
import { McpFormDialog, type McpEditState } from './McpFormDialog';
import { dialogOverlay, dialogPanel } from '../../../../components/ui/motion';
import { PackageMcpGroups } from '../PackageResourceGroups';
import { McpProvider } from './McpProvider';
import { t } from '../../../../app/i18n';

/** 设置 › MCP Server：stdio 服务器的增删改、启停与连接状态（视图由主进程持有，页面只做镜像与操作）。 */
export function McpTab() {
  // null 表示尚未读到列表，避免闪烁出错误的空态。
  const [servers, setServers] = useState<McpServerView[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<McpEditState>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [entries, setEntries] = useState<McpRegistryEntry[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [addingName, setAddingName] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  // 写入列表；connecting 是中间态：500ms 后自动再拉一次（至多 followUps 次），
  // 让“添加/重连 → 连接中 → 已连接/失败”在页面上落定，不做常驻轮询。
  const settle = (views: McpServerView[], followUps = 0) => {
    setServers(views);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!window.tiAgent) return;
    if (views.some((view) => view.status === 'connecting') && followUps < 2) {
      timerRef.current = window.setTimeout(() => {
        void window.tiAgent?.capability
          .listMcpServers()
          .then((next) => settle(next, followUps + 1))
          .catch((cause) => setError(errorText(cause)));
      }, 500);
    }
  };

  useEffect(() => {
    void window.tiAgent?.capability
      .listMcpServers()
      .then((views) => settle(views))
      .catch((cause) => setError(errorText(cause)));
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  // 启停即时保存 + 失败回滚（与其他设置页签一致）。
  const toggle = async (server: McpServerView, next: boolean) => {
    if (!window.tiAgent || busy) return;
    setBusy(true);
    const previous = servers;
    setServers(
      (previous ?? []).map((view) => (view.id === server.id ? { ...view, enabled: next } : view)),
    );
    try {
      settle(await window.tiAgent.capability.updateMcpServer(server.id, { enabled: next }));
    } catch (cause) {
      setServers(previous);
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  const reconnect = async (id: string) => {
    if (!window.tiAgent || busy) return;
    setBusy(true);
    try {
      settle(await window.tiAgent.capability.refreshMcpServer(id));
    } catch (cause) {
      showToast({
        variant: 'error',
        title: t('auto.b249d5ef', '重连失败'),
        description: errorText(cause),
      });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.tiAgent || busy) return;
    setBusy(true);
    try {
      settle(await window.tiAgent.capability.removeMcpServer(id));
      setConfirmId(null);
    } catch (cause) {
      // 删除失败也要让用户看到原因：关闭确认框，错误经 toast 提示。
      setConfirmId(null);
      showToast({ variant: 'error', title: errorTitle.delete, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  // registry 搜索：官方目录只读，联网与否由主进程把关（离线模式会直接抛错）。
  const searchRegistry = async () => {
    if (!window.tiAgent || searching) return;
    setSearching(true);
    setSearchError(null);
    try {
      setEntries(await window.tiAgent.capability.searchMcpRegistry(query.trim()));
    } catch (cause) {
      setEntries(null);
      setSearchError(
        t('settings.mcpRegistrySearchFailed', '搜索失败：{{0}}', { 0: errorText(cause) }),
      );
    } finally {
      setSearching(false);
    }
  };

  const addFromRegistry = async (entry: McpRegistryEntry) => {
    if (!window.tiAgent || busy) return;
    setBusy(true);
    setAddingName(entry.name);
    try {
      settle(await window.tiAgent.capability.addMcpServer(registryEntryConfig(entry)));
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.create, description: errorText(cause) });
    } finally {
      setBusy(false);
      setAddingName(null);
    }
  };

  if (!window.tiAgent) {
    return (
      <div className="grid gap-10">
        <SectionHeader title="MCP Server" />
        <p className="text-13 text-ink-3">{t('auto.4d234e38', 'MCP 管理仅在桌面端可用。')}</p>
      </div>
    );
  }

  return (
    <div className="grid gap-10">
      <SectionHeader
        action={
          <Button onClick={() => setDialog({ mode: 'create' })} size="sm" variant="secondary">
            <Plus />
            {t('auto.ebf91996', '添加服务器')}
          </Button>
        }
        title="MCP Server"
      />
      <SettingsGroup
        description={t(
          'settings.mcpRegistryHint',
          '官方目录（registry.modelcontextprotocol.io）里的服务器，搜到后点「添加」直接装上；点「添加」会立刻用 npx 启动那个包 —— 等于在本机运行第三方代码，想清楚再点。',
        )}
        title={t('settings.mcpRegistryTitle', '从 MCP registry 搜索')}
      >
        <div className="grid gap-3 py-3.5">
          <div className="flex items-center gap-2">
            <Input
              autoComplete="off"
              className="flex-1"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                void searchRegistry();
              }}
              placeholder={t(
                'settings.mcpRegistryPlaceholder',
                '关键词，如 filesystem、github、postgres',
              )}
              value={query}
            />
            <Button
              disabled={searching || busy || !query.trim()}
              onClick={() => void searchRegistry()}
              size="sm"
              variant="secondary"
            >
              {searching
                ? t('settings.mcpRegistrySearching', '搜索中…')
                : t('settings.mcpRegistrySearch', '搜索')}
            </Button>
          </div>
          {searchError && (
            <p className="text-xs text-red" role="alert">
              {searchError}
            </p>
          )}
          {entries !== null && entries.length === 0 && (
            <p className="text-xs text-ink-3">
              {t('settings.mcpRegistryEmpty', '没找到匹配的服务器，换个关键词试试。')}
            </p>
          )}
          {entries !== null && entries.length > 0 && (
            <ul className="grid">
              {entries.map((entry) => (
                <li
                  className="flex items-center justify-between gap-4 border-b py-3 last:border-0"
                  key={entry.name}
                >
                  <div className="grid min-w-0 gap-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <strong className="truncate text-13">{entry.name}</strong>
                      {entry.title && (
                        <span className="truncate text-xs text-ink-2">{entry.title}</span>
                      )}
                      <span className="text-xs text-ink-3">
                        {entry.type === 'stdio'
                          ? t('settings.mcpTransportStdio', '本地命令')
                          : t('settings.mcpTransportHttp', '远程地址')}
                      </span>
                      {entry.version && (
                        <span className="text-xs text-ink-3">
                          {t('settings.mcpRegistryVersion', '版本 {{0}}', { 0: entry.version })}
                        </span>
                      )}
                    </div>
                    {entry.description && (
                      <p className="truncate text-xs text-ink-3" title={entry.description}>
                        {entry.description}
                      </p>
                    )}
                    {entry.env && entry.env.length > 0 && (
                      <p className="truncate text-xs text-ink-3">
                        {t('settings.mcpRegistryEnv', '需要环境变量：{{0}}（添加后到编辑里补上）', {
                          0: (entry.env.filter((item) => item.required).length
                            ? entry.env.filter((item) => item.required)
                            : entry.env
                          )
                            .map((item) => item.name)
                            .join('、'),
                        })}
                      </p>
                    )}
                  </div>
                  <Button
                    disabled={busy}
                    onClick={() => void addFromRegistry(entry)}
                    size="sm"
                    variant="outline"
                  >
                    {addingName === entry.name
                      ? t('settings.mcpRegistryAdding', '添加中…')
                      : t('settings.mcpRegistryAdd', '添加')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SettingsGroup>
      {servers !== null && servers.length === 0 && (
        <SettingsGroup>
          <div className="grid gap-1 py-3.5">
            <span className="text-13 font-medium text-ink">
              {t('auto.33e09ec0', '还没有 MCP 服务器')}
            </span>
            <span className="text-xs leading-relaxed text-ink-3">
              {t(
                'auto.af266280',
                '支持以本地命令（如 npx）启动的 stdio 服务器，添加后自动连接并检测工具。',
              )}
            </span>
          </div>
        </SettingsGroup>
      )}
      {servers !== null && servers.length > 0 && (
        <SettingsGroup>
          <ul className="grid">
            {servers.map((server) => {
              const badge = mcpStatusBadge(server.status, server.toolCount);
              return (
                <li
                  className="flex items-center justify-between gap-4 border-b py-3 last:border-0"
                  key={server.id}
                >
                  <div className="grid min-w-0 gap-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <strong className="truncate text-13">{server.name}</strong>
                      <span
                        className="inline-flex items-center gap-1.5 text-xs text-ink-3"
                        title={server.error ?? undefined}
                      >
                        {badge.spin ? (
                          <LoaderCircle className={cn('size-3 animate-spin', badge.dotClass)} />
                        ) : (
                          <span className={cn('size-2 shrink-0 rounded-full', badge.dotClass)} />
                        )}
                        {badge.label}
                      </span>
                    </div>
                    {/* error=红点 + 摘要可见、完整消息悬停可见（依赖状态说明原因，§4.4）。 */}
                    {server.status === 'error' && server.error ? (
                      <p className="truncate text-xs text-red" title={server.error}>
                        {server.error}
                      </p>
                    ) : null}
                    {server.blocked?.length ? (
                      <p
                        className="truncate text-xs text-ink-3"
                        title={server.blocked
                          .map((item) => `${item.name}：${item.reason}`)
                          .join('\n')}
                      >
                        {t('settings.mcpBlocked', '已拦下 {{0}} 个工具：{{1}}', {
                          0: server.blocked.length,
                          1: server.blocked.map((item) => item.reason).join('、'),
                        })}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Switch
                      checked={server.enabled}
                      disabled={busy}
                      label={t('auto.fc8feec0', '启用 {{0}}', { 0: server.name })}
                      onChange={(next) => void toggle(server, next)}
                    />
                    <Button
                      aria-label={t('auto.b875c5ea', '重连 {{0}}', { 0: server.name })}
                      disabled={busy || !server.enabled}
                      onClick={() => void reconnect(server.id)}
                      size="icon-sm"
                      variant="ghost"
                    >
                      <RefreshCw />
                    </Button>
                    <Button
                      aria-label={t('auto.43478e8a', '编辑 {{0}}', { 0: server.name })}
                      disabled={busy}
                      onClick={() => setDialog({ mode: 'edit', server })}
                      size="icon-sm"
                      variant="ghost"
                    >
                      <Pencil />
                    </Button>
                    <Button
                      aria-label={t('auto.13620aeb', '删除 {{0}}', { 0: server.name })}
                      disabled={busy}
                      onClick={() => setConfirmId(server.id)}
                      size="icon-sm"
                      variant="ghost"
                    >
                      <Trash2 />
                    </Button>
                  </div>
                  <AlertDialog.Root
                    onOpenChange={(open) => !open && !busy && setConfirmId(null)}
                    open={confirmId === server.id}
                  >
                    <AlertDialog.Portal>
                      <AlertDialog.Overlay className={dialogOverlay} />
                      <AlertDialog.Content className={cn(dialogPanel, 'max-w-sm')}>
                        <AlertDialog.Title className="text-base font-semibold">
                          {t('auto.782daf07', '删除 {{0}}？', { 0: server.name })}
                        </AlertDialog.Title>
                        <AlertDialog.Description className="mt-2 text-xs leading-relaxed text-ink-3">
                          {t(
                            'auto.b0559600',
                            '将移除该服务器配置并断开连接，Agent 不再能使用它的工具。此操作不可撤销。',
                          )}
                        </AlertDialog.Description>
                        <div className="mt-4 flex items-center justify-end gap-2">
                          <Button
                            disabled={busy}
                            onClick={() => setConfirmId(null)}
                            variant="ghost"
                          >
                            {t('auto.2cd0f3be', '取消')}
                          </Button>
                          <Button
                            disabled={busy}
                            onClick={() => void remove(server.id)}
                            variant="destructive"
                          >
                            {busy ? t('auto.5e8e7af5', '删除中…') : t('auto.2f9daa82', '删除')}
                          </Button>
                        </div>
                      </AlertDialog.Content>
                    </AlertDialog.Portal>
                  </AlertDialog.Root>
                </li>
              );
            })}
          </ul>
        </SettingsGroup>
      )}
      <PackageMcpGroups />
      <McpProvider />
      {error && (
        <p className="text-xs text-red" role="alert">
          {error}
        </p>
      )}
      {dialog && (
        <McpFormDialog
          editing={dialog}
          onClose={() => setDialog(null)}
          onSaved={(views) => settle(views)}
        />
      )}
    </div>
  );
}
