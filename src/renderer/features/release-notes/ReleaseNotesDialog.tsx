// 更新后首次启动的提示弹窗：只说「已更新到最新版本」，不展示具体更新内容。
import { useState } from 'react';
import { Dialog } from 'radix-ui';
import { Button } from '../../components/ui/button';
import { dialogOverlay, dialogPanel } from '../../components/ui/motion';
import { cn } from '../../lib/utils';
import { isSmokeTest } from '../onboarding/onboarding-state';
import { takePendingUpdate } from './notes';
import { t } from '../../app/i18n';

export function ReleaseNotesDialog() {
  const [updated] = useState(() => {
    if (isSmokeTest || !window.tiAgent) return null;
    const version = window.tiAgent.version;
    return takePendingUpdate(version) ? version : null;
  });
  const [open, setOpen] = useState(updated !== null);
  if (!updated) return null;

  return (
    <Dialog.Root onOpenChange={setOpen} open={open}>
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlay} />
        <Dialog.Content className={cn(dialogPanel, 'max-w-md')}>
          <Dialog.Title className="text-base font-semibold">
            {t('auto.6358957d', '已更新到最新版本')}
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-13 leading-relaxed text-ink-3">
            {t('auto.2e1e0f9a', '当前版本 {{0}}，更新已完成。', { 0: updated })}
          </Dialog.Description>
          <div className="mt-5 flex justify-end">
            <Button autoFocus onClick={() => setOpen(false)}>
              {t('auto.de32e201', '知道了')}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
