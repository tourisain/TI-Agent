import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import type { McpServerStatus } from '../../../../../shared/api';
import { Switch } from '@/components/ui/beautifului/atoms/Switch';
import { Button } from '../../../../components/ui/button';
import { errorText } from '../../../../workspace/store';
import { errorTitle, showToast } from '../../../../app/toasts';
import { SettingsGroup } from '../../SettingsGroup';
import { SettingRow } from '../../SettingRow';
import { t } from '../../../../app/i18n';

/**
 * 设置 › MCP Server › 对外提供本机 MCP 服务：把 TI Agent 当成别的 Agent 的工具源。
 *
 * 服务只监听本机、每次请求要带令牌；开启后地址与令牌每次启动都会换，
 * 所以下面那份配置要在每次启动后重新贴进客户端。
 */
export function McpProvider() {
  const [status, setStatus] = useState<McpServerStatus | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void window.tiAgent?.settings
      .getMcpServer()
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);

  const toggle = async (next: boolean) => {
    if (!window.tiAgent || busy) return;
    setBusy(true);
    try {
      setStatus(await window.tiAgent.settings.setMcpServer(next));
    } catch (cause) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(cause) });
    } finally {
      setBusy(false);
    }
  };

  const copy = (text: string) => {
    void navigator.clipboard.writeText(text).then(
      () => showToast({ variant: 'success', title: t('settings.mcpProviderCopied', '已复制') }),
      (cause: unknown) =>
        showToast({ variant: 'error', title: errorTitle.copy, description: errorText(cause) }),
    );
  };

  return (
    <SettingsGroup
      description={t(
        'settings.mcpProviderHint',
        '开启后本机的 MCP 客户端（比如别的 Agent）就能把 TI Agent 当工具用：跑一轮对话、按符号检索代码。',
      )}
      settingId="mcp-provider"
      title={t('settings.mcpProviderGroup', '对外提供本机 MCP 服务')}
    >
      <SettingRow
        description={t(
          'settings.mcpProviderRow',
          '默认关闭。开启后只监听本机、请求要带令牌；端口与令牌每次启动都会换。',
        )}
        settingId="mcp-provider-enabled"
        title={t('settings.mcpProviderEnabled', '启用')}
      >
        <Switch
          checked={status?.enabled ?? false}
          disabled={busy}
          label={t('settings.mcpProviderEnabled', '启用')}
          onChange={(next) => void toggle(next)}
        />
      </SettingRow>
      {status?.enabled && (
        <>
          <SettingRow
            description={t(
              'settings.mcpProviderUrlDesc',
              '直接调这个地址也行（POST JSON-RPC，带 Authorization: Bearer 令牌）。',
            )}
            nested
            settingId="mcp-provider-url"
            title={t('settings.mcpProviderUrl', '服务地址')}
          >
            <code className="rounded-control bg-field px-2 py-1 text-xs">{status.url}</code>
          </SettingRow>
          <SettingRow
            description={t(
              'settings.mcpProviderConfigDesc',
              '把这段加进客户端的 MCP 配置：客户端启动桥接脚本，脚本把请求转发到这个地址。',
            )}
            nested
            settingId="mcp-provider-config"
            title={t('settings.mcpProviderConfig', '客户端配置')}
          >
            <div className="grid gap-2">
              <pre className="w-[22rem] overflow-auto rounded-control bg-field p-2 text-xs leading-relaxed">
                {status.clientConfig}
              </pre>
              <Button onClick={() => copy(status.clientConfig)} size="sm" variant="secondary">
                <Copy />
                {t('settings.mcpProviderCopy', '复制配置')}
              </Button>
            </div>
          </SettingRow>
        </>
      )}
    </SettingsGroup>
  );
}
