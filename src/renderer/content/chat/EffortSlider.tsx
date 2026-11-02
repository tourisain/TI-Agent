// 思考强度滑杆（Claude Code 样式）：横向拖动改档位，档位名随动换。
//
// 拖动过程中只改本地预览，松手才提交：每一格都发一次 IPC 既吵又会闪。
import { useState } from 'react';
import { Slider } from '@/components/ui/beautifului/atoms/Slider';
import { cn } from '../../lib/utils';
import { effortLevelLabel } from '../../../shared/llm-presets';
import { t } from '../../app/i18n';

export function EffortSlider({
  levels,
  value,
  onCommit,
}: {
  /** 该模型开启的档位（按弱到强排列）。 */
  levels: string[];
  /** 当前档位；不在列表里时按第一档显示。 */
  value: string | null;
  /** 松手时提交选中的档位。 */
  onCommit: (level: string) => void;
}) {
  const current = Math.max(0, levels.indexOf(value ?? ''));
  const [preview, setPreview] = useState<number | null>(null);
  const shown = preview ?? current;
  const level = levels[shown] ?? '';

  return (
    <div className="grid gap-2.5 px-1.5 py-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-xs text-ink-3">{t('auto.9c41b3a9', '思考强度')}</span>
        {/* 档位名换挡时淡入：滑杆的动静要看得见。 */}
        <span
          className="animate-[fade-in_150ms_ease-out_both] text-13 font-medium text-ink"
          key={level}
        >
          {effortLevelLabel(level)}
        </span>
      </div>
      {/* 只有一档时不给滑杆：拖不动的东西不该长得像能拖。 */}
      {levels.length > 1 ? (
        <>
          <Slider
            ariaLabel={t('auto.9c41b3a9', '思考强度')}
            max={Math.max(1, levels.length - 1)}
            min={0}
            onValueChange={(next) => setPreview(Math.round(next))}
            onValueCommit={(next) => {
              const picked = levels[Math.round(next)];
              setPreview(null);
              if (picked) onCommit(picked);
            }}
            step={1}
            value={shown}
          />
          <div className="flex justify-between">
            {levels.map((item, index) => (
              <span
                className={cn(
                  'text-2xs transition-colors duration-150',
                  index === shown ? 'text-ink' : 'text-ink-3',
                )}
                key={item}
              >
                {effortLevelLabel(item)}
              </span>
            ))}
          </div>
        </>
      ) : (
        <p className="text-2xs text-ink-3">{t('auto.3764ed70', '该模型只有这一档思考强度。')}</p>
      )}
    </div>
  );
}
