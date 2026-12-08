// AI 行为授权确认弹窗：主进程要跑有副作用的命令或写文件时推一条请求过来，用户点头才放行。
// 挂在应用层（见 app/App.tsx）：任何会话发起请求都能弹出来，不看当前聚焦在哪个标签。
import { useEffect, useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import { Button } from '../../components/ui/button';
import { dialogOverlay, dialogPanel } from '../../components/ui/motion';
import { cn } from '../../lib/utils';
import type { ApprovalRequest } from '../../../shared/permissions';
import { t } from '../../app/i18n';

/** 按动作类型给标题；summary 说清细节，target 给命令/路径全文。 */
function titleOf(kind: ApprovalRequest['kind']): string {
  if (kind === 'bash') return t('auto.68520e05', 'AI 要执行一条命令');
  if (kind === 'write') return t('auto.bba0832f', 'AI 要写入一个文件');
  if (kind === 'screen') return t('auto.7d4b18a2', 'AI 要截取屏幕');
  if (kind === 'upload') return t('auto.5e2b7c41', 'AI 要把一个文件上传到网页');
  if (kind === 'install') return t('auto.9d31ab07', 'AI 要下载并安装一个外部组件');
  return t('auto.74d58761', 'AI 要修改一个文件');
}

export function ApprovalDialog() {
  // 待回话的请求按到达顺序排队：一次只弹一个，回完才轮到下一个。
  const [queue, setQueue] = useState<ApprovalRequest[]>([]);
  const queueRef = useRef<ApprovalRequest[]>([]);
  queueRef.current = queue;
  // 已回话过的 id：点完按钮立刻卸载时不会把同一条回两遍。
  const answered = useRef(new Set<string>());

  useEffect(() => {
    const unsubscribe = window.tiAgent?.session.onApprovalRequest((request) => {
      setQueue((items) => [...items, request]);
    });
    return () => {
      unsubscribe?.();
      // 还没回话的请求一律按拒绝回话：主进程不能一直等着。
      for (const item of queueRef.current) {
        if (answered.current.has(item.id)) continue;
        answered.current.add(item.id);
        void window.tiAgent?.session.respondApproval(item.id, false)?.catch(() => {});
      }
    };
  }, []);

  const request = queue[0] ?? null;

  /** 回话：同意或拒绝都要真的回到主进程，否则那边会一直等。 */
  const respond = (approved: boolean) => {
    if (!request || answered.current.has(request.id)) return;
    answered.current.add(request.id);
    setQueue((items) => items.filter((item) => item.id !== request.id));
    void window.tiAgent?.session.respondApproval(request.id, approved)?.catch(() => {});
  };

  if (!request) return null;

  return (
    <Dialog.Root
      // Esc 与点遮罩只是关掉弹窗，不代为决定：那一律按拒绝回话。
      onOpenChange={(open) => {
        if (!open) respond(false);
      }}
      open
    >
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlay} />
        <Dialog.Content className={cn(dialogPanel, 'max-w-lg')}>
          <Dialog.Title className="text-base font-semibold">{titleOf(request.kind)}</Dialog.Title>
          <Dialog.Description className="mt-2 text-13 leading-relaxed text-ink-3">
            {request.summary || t('auto.c2b9319a', '这一步需要你的授权。')}
          </Dialog.Description>
          {/* 原因与影响面：主进程按命令内容判出来的，用醒目的颜色放在命令上方。 */}
          {request.reason && (
            <p className="mt-3 rounded-control border border-line bg-field px-3 py-2 text-xs leading-relaxed text-ink-2">
              {request.reason}
            </p>
          )}
          {/* 命令可能很长：等宽整段展示，可滚动，不截断。 */}
          <pre className="mt-3 max-h-56 overflow-auto rounded-control bg-field p-3 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap text-ink-2">
            {request.target}
          </pre>
          <p className="mt-2 text-xs leading-relaxed text-ink-3">
            {t('auto.f210d3de', '拒绝后 AI 这一步会失败，并会把「用户没有批准这个操作」告诉模型。')}
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <Button onClick={() => respond(false)} variant="secondary">
              {t('auto.136de7a8', '拒绝')}
            </Button>
            <Button autoFocus onClick={() => respond(true)}>
              {t('auto.ce7ef28b', '允许一次')}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
