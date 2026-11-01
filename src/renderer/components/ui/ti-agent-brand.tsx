import darkTileLogo from '../../../../assets/TI_Agent_black_bg.svg';
import lightTileLogo from '../../../../assets/TI_Agent_white_bg.svg';
import { cn } from '../../lib/utils';

/**
 * 应用内品牌图：浅色主题用深底方块（与 Cursor 一致，在浅色侧栏上最跳），
 * 深色主题用浅底方块——两版图形完全相同，只换底色与标记色。
 *
 * 尺寸必须由外层给定成方形（size-*），内部用 grid-cols-1/grid-rows-1 固定行列：
 * 之前用 h-full + w-auto 时，SVG 的固有尺寸 1024 会在 grid 行高为 auto 时
 * 被当成实际高度，图片以原尺寸渲染并溢出侧栏。
 */
export function TiAgentBrand({
  alt = 'TI Agent',
  className,
}: {
  alt?: string;
  className?: string;
}) {
  return (
    <span className={cn('inline-grid grid-cols-1 grid-rows-1 shrink-0', className)}>
      <img
        alt={alt}
        className="ti-agent-brand-light col-start-1 row-start-1 size-full object-contain"
        src={darkTileLogo}
      />
      <img
        alt=""
        aria-hidden="true"
        className="ti-agent-brand-dark col-start-1 row-start-1 size-full object-contain"
        src={lightTileLogo}
      />
    </span>
  );
}
