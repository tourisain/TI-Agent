// 瞬时动作结果（打开目录失败、条目操作失败等）任意模块直接调 showToast()；
// 持久状态（工作区镜像加载失败、表单校验）不经过这里，仍内联展示。
import { create } from 'zustand';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { ToastCard, type ToastVariant } from '../components/ui/beautifului/atoms/Toast';
import { Button } from '../components/ui/button';

/**
 * 错误标题目录：同一类失败在全仓只留一个说法。
 * 以前各页面自选字面量（「保存失败」「删除失败」「打开失败」……），同一件事换个页面就换个说法；
 * 这里定下常用几类，调用点直接引用，改文案只改一处。
 * 语义实在不同的失败才留字面量（如「文件已不存在」），不要往这里硬塞。
 */
export const errorTitle = {
  save: '保存失败',
  delete: '删除失败',
  open: '打开失败',
  read: '读取失败',
  load: '加载失败',
  refresh: '刷新失败',
  copy: '复制失败',
  paste: '粘贴失败',
  cancel: '取消失败',
  clear: '清除失败',
  exit: '退出失败',
  reset: '重置失败',
  network: '网络失败',
  create: '新建失败',
  close: '关闭失败',
  send: '发送失败',
  import: '导入失败',
  switch: '切换失败',
  restore: '恢复失败',
  archive: '归档失败',
  generate: '生成失败',
  operation: '操作失败',
} as const;

export interface ToastItem {
  id: number;
  /** neutral：没有成败之分的消息（如 Pi 扩展的通知）。 */
  variant: ToastVariant | 'neutral';
  title: string;
  description?: string;
  /** 可选动作（如「重试」）：点一下先关掉这条通知，再执行动作。 */
  action?: { label: string; onClick: () => void };
}

const MAX_TOASTS = 4;
// 错误需要读的时间长一些；成功一瞥即走。
const TTL_MS: Record<ToastItem['variant'], number> = { error: 8000, success: 4000, neutral: 6000 };

const timers = new Map<number, ReturnType<typeof setTimeout>>();

function clearTimer(id: number) {
  const timer = timers.get(id);
  if (timer) {
    clearTimeout(timer);
    timers.delete(id);
  }
}

let pulseSeq = 0;

type Store = {
  toasts: ToastItem[];
  push(toast: Omit<ToastItem, 'id'>): void;
  dismiss(id: number): void;
};

export const useToastStore = create<Store>((set, get) => ({
  toasts: [],
  push: (toast) => {
    const id = ++pulseSeq;
    set((state) => {
      const next = [...state.toasts, { id, ...toast }];
      // 超出上限丢最旧，避免持续失败刷屏。
      const dropped = next.length > MAX_TOASTS ? next.splice(0, next.length - MAX_TOASTS) : [];
      for (const item of dropped) clearTimer(item.id);
      return { toasts: next };
    });
    timers.set(
      id,
      setTimeout(() => get().dismiss(id), TTL_MS[toast.variant]),
    );
  },
  dismiss: (id) => {
    clearTimer(id);
    set((state) => ({ toasts: state.toasts.filter((item) => item.id !== id) }));
  },
}));

/** 组件外的命令式入口。 */
export function showToast(toast: Omit<ToastItem, 'id'>) {
  useToastStore.getState().push(toast);
}

/** 钉在 AppShell 的 main#app-main 末尾。App 的 MotionConfig 盖不到这里，降低动效要单独声明。 */
export function ToastHost() {
  const toasts = useToastStore((state) => state.toasts);
  const dismiss = useToastStore((state) => state.dismiss);
  return (
    <MotionConfig reducedMotion="user">
      <div
        data-toast-host=""
        className="pointer-events-none absolute inset-x-0 top-0 z-[70] flex flex-col items-center gap-2 px-4 pt-3"
      >
        <AnimatePresence initial={false}>
          {toasts.map((toast) => {
            const action = toast.action;
            return (
              <motion.div
                key={toast.id}
                layout
                initial={{ opacity: 0, y: -12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
              >
                <ToastCard
                  variant={toast.variant}
                  title={toast.title}
                  description={toast.description}
                  onClose={() => dismiss(toast.id)}
                  action={
                    action ? (
                      <Button
                        size="sm"
                        variant="outline"
                        // 先关通知再执行动作：动作失败会另出一条浮窗，这条不该还杵在原地。
                        onClick={() => {
                          dismiss(toast.id);
                          action.onClick();
                        }}
                      >
                        {action.label}
                      </Button>
                    ) : undefined
                  }
                />
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
