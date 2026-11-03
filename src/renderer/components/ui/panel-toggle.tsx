import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { t } from '../../app/i18n';
import { IconButton } from './beautifului/atoms/IconButton';

type PanelToggleButtonProps = {
  collapsed: boolean;
  onToggle: () => void;
  /** 面板名称，用于生成「展开/收起 ××」提示。 */
  label: string;
  /** 可选:受控面板元素的 id,映射到 aria-controls。 */
  controlsId?: string;
};

export function PanelToggleButton({
  collapsed,
  onToggle,
  label,
  controlsId,
}: PanelToggleButtonProps) {
  const Icon = collapsed ? PanelLeftOpen : PanelLeftClose;
  return (
    <IconButton
      aria-controls={controlsId}
      aria-expanded={!collapsed}
      aria-label={
        collapsed
          ? t('auto.5db755b0', '展开{{0}}', { 0: label })
          : t('auto.0a46fe21', '收起{{0}}', { 0: label })
      }
      onClick={onToggle}
      title={
        collapsed
          ? t('auto.5db755b0', '展开{{0}}', { 0: label })
          : t('auto.0a46fe21', '收起{{0}}', { 0: label })
      }
    >
      <Icon className="size-4" strokeWidth={1.8} />
    </IconButton>
  );
}
