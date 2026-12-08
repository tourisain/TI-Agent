/**
 * 截图放大镜与取色的几何/换算部分。
 *
 * 抽成纯函数是为了能测：放大镜该取原图哪一块、贴在屏幕哪个位置、像素怎么变成 #RRGGBB，
 * 这几件事全是算出来的，跟 canvas 与 React 无关。
 */
export interface Point {
  x: number;
  y: number;
}

export interface Box {
  x: number;
  y: number;
  size: number;
}

/** 放大镜边长（CSS 像素）。 */
export const LOUPE_SIZE = 120;
/** 放大倍数：屏幕上 1 个 DIP 对应放大镜里这么多像素。 */
export const LOUPE_ZOOM = 10;

/**
 * 放大镜贴在哪：默认在光标右下方，贴边时翻到另一侧，始终不越出可视区。
 * 偏移 16px 是为了不让放大镜挡住正被取色的那个像素。
 */
export function loupeBox(point: Point, size: number, width: number, height: number): Box {
  const offset = 16;
  const x = point.x + offset + size > width ? point.x - offset - size : point.x + offset;
  const y = point.y + offset + size > height ? point.y - offset - size : point.y + offset;
  return {
    x: Math.max(0, Math.min(x, width - size)),
    y: Math.max(0, Math.min(y, height - size)),
    size,
  };
}

/**
 * 放大镜要从原图取的区域（图片像素）。
 *
 * 取的是「光标那个像素周围」的一小块：块越小放大越多，所以边长 = 放大镜边长 × 屏幕缩放 / 放大倍数。
 * 越界时把起点夹回图内 —— 贴着屏幕边缘取色不该读到图外的空白。
 */
export function loupeSource(
  point: Point,
  scale: number,
  zoom: number,
  size: number,
): { sx: number; sy: number; sw: number; sh: number } {
  const side = Math.max(1, Math.round((size * scale) / zoom));
  return {
    sx: Math.round(point.x * scale - side / 2),
    sy: Math.round(point.y * scale - side / 2),
    sw: side,
    sh: side,
  };
}

/** 光标位置对应的图片像素坐标（夹到图内）。 */
export function pixelAt(
  point: Point,
  scale: number,
  imageWidth: number,
  imageHeight: number,
): { x: number; y: number } {
  return {
    x: Math.max(0, Math.min(Math.round(point.x * scale), imageWidth - 1)),
    y: Math.max(0, Math.min(Math.round(point.y * scale), imageHeight - 1)),
  };
}

/** 三个通道合成 #RRGGBB（大写，便于直接贴进 CSS 或设计稿）。 */
export function toHex(r: number, g: number, b: number): string {
  const hex = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return '#' + hex(r) + hex(g) + hex(b);
}
