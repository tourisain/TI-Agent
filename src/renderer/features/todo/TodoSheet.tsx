import { useRef, type ReactNode } from 'react';
import { Dialog } from 'radix-ui';
import { X } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { cn } from '../../lib/utils';
import { sheetUp } from '../../components/ui/motion';
import { t } from '../../app/i18n';

/** 新建/编辑与详情共用的底部滑出面板壳。 */
export function TodoSheet({
  label,
  title,
  onClose,
  children,
  fixedHeight = false,
}: {
  label: string;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** 详情用：卡片固定为所在视图 85% 高，溢出裁切，滚动由各内容区自理。 */
  fixedHeight?: boolean;
}) {
  const panelRef = useRef<HTMLElement>(null);
  return (
    // 外层留着定位上下文：面板是相对这个容器绝对定位的，去掉它位置就变了。
    <div className="absolute inset-0 z-40">
      <Dialog.Root onOpenChange={(open) => !open && onClose()} open>
        <Dialog.Overlay className="absolute inset-0 z-40" />
        <Dialog.Content
          asChild
          onOpenAutoFocus={(event) => {
            // 自己聚焦面板：挂载时把焦点移入面板，Esc 与读屏才能立即作用于对话框；
            // 面板内已有焦点（如标题输入的 autoFocus）时不抢占。
            // preventScroll 必须带上：入场动画期间面板越出容器底边，默认聚焦会把
            // overflow-hidden 祖先滚动 1.5rem 再钳回，背景随之上跳又落回（抖动）。
            event.preventDefault();
            const panel = panelRef.current;
            if (panel && !panel.contains(document.activeElement))
              panel.focus({ preventScroll: true });
          }}
        >
          <section
            aria-label={label}
            aria-modal="true"
            className={cn(
              sheetUp,
              'absolute inset-x-0 bottom-0 mx-auto flex w-full max-w-xl flex-col rounded-t-2xl bg-surface p-5 shadow-overlay outline-none max-md:px-4',
              fixedHeight
                ? 'h-[85%] overflow-hidden'
                : 'max-h-[calc(100%-2rem)] overflow-y-auto [scrollbar-width:none]',
            )}
            ref={panelRef}
            tabIndex={-1}
          >
            <div className="flex items-start justify-between gap-3">
              <Dialog.Title className="break-words text-base font-semibold tracking-tight">
                {title}
              </Dialog.Title>
              <Button
                aria-label={t('auto.3fd47edc', '关闭')}
                className="-mr-2 shrink-0"
                onClick={onClose}
                size="icon-sm"
                variant="ghost"
              >
                <X />
              </Button>
            </div>
            {children}
          </section>
        </Dialog.Content>
      </Dialog.Root>
    </div>
  );
}
