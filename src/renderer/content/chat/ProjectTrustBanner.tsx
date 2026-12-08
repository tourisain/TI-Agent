// 目录信任提示：项目里带有会被自动加载的规则、技能、命令或扩展时先问一句。
// 不信任期间这些资源一律不加载（文件照常读写）；点「信任」后主进程按新状态重建会话，
// 新快照推回来，提示条随之消失。
import { useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import type { WorkspaceChat } from '../../../shared/api';
import { Button } from '@/components/ui/button';
import { errorText } from '../../workspace/store';
import { errorTitle, showToast } from '../../app/toasts';
import { t } from '../../app/i18n';

export function ProjectTrustBanner({ chat }: { chat: WorkspaceChat | null }) {
  const [busy, setBusy] = useState(false);
  const trust = chat?.projectTrust;
  const projectId = chat?.projectId;
  if (!projectId || !trust?.needsDecision) return null;
  const decide = async (trusted: boolean) => {
    setBusy(true);
    try {
      await window.tiAgent?.workspace?.setProjectTrust(projectId, trusted);
    } catch (error) {
      showToast({ variant: 'error', title: errorTitle.save, description: errorText(error) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mb-2 flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-13">
      <div className="flex items-start gap-2">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" />
        <div className="min-w-0 text-ink-2">
          {t(
            'projectTrust.body',
            '这个项目里有会被自动加载的规则、技能、命令或扩展。信任之后它们才会生效；不信任也照常读写文件，只是不加载这些配置。',
          )}
        </div>
      </div>
      <div className="flex gap-2">
        <Button disabled={busy} onClick={() => void decide(true)} size="sm" type="button">
          {t('projectTrust.trust', '信任这个项目')}
        </Button>
        <Button
          disabled={busy}
          onClick={() => void decide(false)}
          size="sm"
          type="button"
          variant="ghost"
        >
          {t('projectTrust.skip', '不信任')}
        </Button>
      </div>
    </div>
  );
}
