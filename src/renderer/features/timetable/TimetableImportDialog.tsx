import { useState } from 'react';
import { Dialog } from 'radix-ui';
import { FileUp, Sparkles } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { errorTitle, showToast } from '../../app/toasts';
import { dialogOverlay, dialogPanel } from '../../components/ui/motion';
import { t } from '../../app/i18n';

/**
 * 课表导入弹窗：粘贴文本或上传截图生成课表，不需要登录任何学校系统。
 *
 * 入口只有课表页右上角那个「导入课表」按钮 —— 页面里不再摆一大块导入区。
 */
export function TimetableImportDialog({
  open,
  onClose,
  semester,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  /** 导入到哪个学期；不传由主进程取默认学期。 */
  semester?: string;
  /** 导入成功后的回调（宿主负责刷新自己的状态）。 */
  onSuccess: () => void;
}) {
  const [text, setText] = useState('');
  const [image, setImage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pickImage = async (file: File | undefined) => {
    if (!file) {
      setImage(null);
      return;
    }
    if (!file.type.startsWith('image/')) {
      showToast({ variant: 'error', title: t('auto.35fc5609', '请选择图片文件') });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setImage(typeof reader.result === 'string' ? reader.result : null);
    reader.readAsDataURL(file);
  };

  const runImport = async () => {
    if (!text.trim() && !image) {
      showToast({ variant: 'error', title: t('auto.579649d8', '请先粘贴课表文本或选择截图') });
      return;
    }
    setBusy(true);
    try {
      const result = await window.tiAgent!.timetable.importLessons({
        ...(semester === undefined ? {} : { semester }),
        ...(text.trim() ? { text: text.trim() } : {}),
        ...(image ? { image } : {}),
      });
      if (!result.ok) {
        showToast({ variant: 'error', title: errorTitle.import, description: result.error });
        return;
      }
      showToast({
        variant: 'success',
        title: t('auto.41598bb8', '已导入 {{0}} 门课', { 0: result.imported }),
        description:
          result.source === 'model'
            ? t('auto.6b408321', '由已接入的大模型识别')
            : t('auto.e6971330', '由本地规则识别'),
      });
      setText('');
      setImage(null);
      onSuccess();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root onOpenChange={(next) => !next && !busy && onClose()} open={open}>
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlay} />
        <Dialog.Content className={dialogPanel}>
          <Dialog.Title className="text-base font-semibold">
            {t('auto.9fdc3412', '导入课表')}
          </Dialog.Title>
          <Dialog.Description className="mt-1.5 text-xs leading-relaxed text-ink-3">
            {t(
              'auto.7ca94a13',
              '粘贴课表文本，或上传一张课表截图。已接入大模型时由模型识别，否则按「周几 + 第几节-第几节」的文本规则解析。',
            )}
          </Dialog.Description>
          <div className="mt-4 grid gap-3">
            <textarea
              aria-label={t('auto.7f1de83f', '课表文本')}
              className="min-h-32 w-full resize-y rounded-card border border-line bg-field p-3 text-13 text-ink outline-none placeholder:text-ink-3 focus:border-line-strong"
              onChange={(event) => setText(event.target.value)}
              placeholder={t(
                'auto.6ef159fd',
                '高等数学 1-16周 周一 第1-2节 教三 201\n大学英语 1-16周 周三 第3-4节 明德楼 305',
              )}
              value={text}
            />
            <label className="inline-flex cursor-pointer items-center gap-2 text-13 text-ink-2">
              <FileUp className="size-4" />
              {image
                ? t('auto.0b6de725', '已选择截图，点击可更换')
                : t('auto.a1703aaf', '选择课表截图')}
              <input
                accept="image/*"
                className="hidden"
                onChange={(event) => void pickImage(event.target.files?.[0])}
                type="file"
              />
            </label>
            <div className="flex justify-end gap-2">
              <Button disabled={busy} onClick={onClose} variant="ghost">
                {t('auto.2cd0f3be', '取消')}
              </Button>
              <Button disabled={busy} onClick={() => void runImport()}>
                <Sparkles className="size-4" />
                {busy ? t('auto.09f0210a', '识别中…') : t('auto.b651c415', '生成课表')}
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
