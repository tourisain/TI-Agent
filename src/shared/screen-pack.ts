/**
 * 拼图的排布：把 N 帧排进一张图。
 *
 * 格子按帧数算行列（近方形网格），每格保持源画面的比例 —— 变形会让模型把字认错。
 * 一张图里帧的时序不动：格子 i 放第 i 帧。
 */

export interface SheetCell {
  /** 这一格放第几帧（从 0 开始，按时间顺序）。 */
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SheetLayout {
  columns: number;
  rows: number;
  cells: SheetCell[];
}

/**
 * 排布：近方形网格，格子等大。
 *
 * 行列都取 ceil(sqrt(n)) 的邻数，让格子接近方形 —— 满屏的方格里放宽幅画面会浪费左右。
 */
export function layoutSheet(frameCount: number, width: number, height: number): SheetLayout {
  const cells: SheetCell[] = [];
  if (frameCount <= 0 || width <= 0 || height <= 0) return { columns: 0, rows: 0, cells };
  const columns = Math.ceil(Math.sqrt(frameCount));
  const rows = Math.ceil(frameCount / columns);
  const cellWidth = width / columns;
  const cellHeight = height / rows;
  for (let index = 0; index < frameCount; index += 1) {
    const column = index % columns;
    const row = Math.floor(index / columns);
    cells.push({
      index,
      x: column * cellWidth,
      y: row * cellHeight,
      width: cellWidth,
      height: cellHeight,
    });
  }
  return { columns, rows, cells };
}

/**
 * 在格子里按源画面的比例居中放一幅画（不拉伸）。
 *
 * 源画面比格子宽就留上下空白，比格子高就留左右空白 —— 宁可留边也不能变形。
 */
export function fitRect(cell: SheetCell, sourceWidth: number, sourceHeight: number): SheetCell {
  if (sourceWidth <= 0 || sourceHeight <= 0) return cell;
  const scale = Math.min(cell.width / sourceWidth, cell.height / sourceHeight);
  const width = sourceWidth * scale;
  const height = sourceHeight * scale;
  return {
    index: cell.index,
    x: cell.x + (cell.width - width) / 2,
    y: cell.y + (cell.height - height) / 2,
    width,
    height,
  };
}
