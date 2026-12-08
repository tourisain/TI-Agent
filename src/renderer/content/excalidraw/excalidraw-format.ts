// .excalidraw 画布文件的解析与编辑（渲染层纯函数：不碰 DOM/IPC，测试直接跑）。
// 只维护支持的几何字段；未知元素与未知字段原样保留，保存时照原样写回 ——
// 编辑过的画布回到 Excalidraw 里不丢数据。

/** 画布上的一个元素（含未知类型）。raw 是磁盘上的原对象；
 *  编辑时替换 raw（保留其余字段），派生字段由 readEntry 归一化。 */
export interface ExcalidrawEntry {
  raw: Record<string, unknown>;
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  strokeColor: string;
  backgroundColor: string;
  strokeWidth: number;
  opacity: number;
  text: string;
  /** 线/箭头/手绘的局部路径；矩形类元素为 null。 */
  points: Array<[number, number]> | null;
}

export interface ExcalidrawScene {
  /** 顶层字段（type/version/appState/files 等）：保存时照原样写回。 */
  root: Record<string, unknown>;
  elements: ExcalidrawEntry[];
}

/** 文字元素没有 fontSize 字段时用的默认字号（画布坐标单位）。 */
export const EXCALIDRAW_FONT_SIZE = 16;

function number(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function string(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function own(object: unknown, key: string): unknown {
  return typeof object === 'object' && object !== null
    ? (object as Record<string, unknown>)[key]
    : undefined;
}

/** 磁盘上的元素对象 → 归一化条目（id/类型缺失也收下，视图层按类型跳过渲染）。 */
export function readEntry(raw: Record<string, unknown>): ExcalidrawEntry {
  let points: Array<[number, number]> | null = null;
  const pointsRaw = own(raw, 'points');
  if (Array.isArray(pointsRaw)) {
    points = [];
    for (const point of pointsRaw) {
      if (
        Array.isArray(point) &&
        point.length === 2 &&
        typeof point[0] === 'number' &&
        typeof point[1] === 'number' &&
        Number.isFinite(point[0]) &&
        Number.isFinite(point[1])
      )
        points.push([point[0], point[1]]);
    }
    if (points.length === 0) points = null;
  }
  return {
    raw,
    id: string(raw.id, ''),
    type: string(raw.type, ''),
    x: number(raw.x, 0),
    y: number(raw.y, 0),
    width: number(raw.width, 0),
    height: number(raw.height, 0),
    angle: number(raw.angle, 0),
    strokeColor: string(raw.strokeColor, '#1e1e1e'),
    backgroundColor: string(raw.backgroundColor, 'transparent'),
    strokeWidth: number(raw.strokeWidth, 1),
    opacity: number(raw.opacity, 100),
    text: string(raw.text, ''),
    points,
  };
}

/** 单个元素的包围盒（points 超出 width/height 时一并计入）。 */
export function entryBounds(entry: ExcalidrawEntry): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  let minX = entry.x;
  let minY = entry.y;
  let maxX = entry.x + entry.width;
  let maxY = entry.y + entry.height;
  if (entry.points) {
    for (const [px, py] of entry.points) {
      const ax = entry.x + px;
      const ay = entry.y + py;
      minX = Math.min(minX, ax);
      maxX = Math.max(maxX, ax);
      minY = Math.min(minY, ay);
      maxY = Math.max(maxY, ay);
    }
  }
  return {
    minX,
    minY,
    maxX: Math.max(maxX, minX + 1),
    maxY: Math.max(maxY, minY + 1),
  };
}

/** 整张画布的包围盒；空画布或不合法数值时退回默认尺寸。 */
export function sceneBounds(
  scene: ExcalidrawScene,
  fallbackWidth = 960,
  fallbackHeight = 600,
): { minX: number; minY: number; maxX: number; maxY: number } {
  if (scene.elements.length === 0)
    return { minX: 0, minY: 0, maxX: fallbackWidth, maxY: fallbackHeight };
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const entry of scene.elements) {
    const box = entryBounds(entry);
    minX = Math.min(minX, box.minX);
    maxX = Math.max(maxX, box.maxX);
    minY = Math.min(minY, box.minY);
    maxY = Math.max(maxY, box.maxY);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY))
    return { minX: 0, minY: 0, maxX: fallbackWidth, maxY: fallbackHeight };
  return { minX, minY, maxX, maxY };
}

/** 解析 .excalidraw 文本；不是画布 JSON 时返回 null（留给调用方提示）。 */
export function parseExcalidraw(text: string): ExcalidrawScene | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const root = parsed as Record<string, unknown>;
  if (!Array.isArray(root.elements)) return null;
  const elements: ExcalidrawEntry[] = [];
  for (const item of root.elements) {
    if (typeof item === 'object' && item !== null)
      elements.push(readEntry(item as Record<string, unknown>));
  }
  return { root, elements };
}

/** 场景 → 磁盘 JSON（保留顶层字段，元素按 raw 原样输出）。 */
export function serializeExcalidraw(scene: ExcalidrawScene): string {
  return JSON.stringify({
    ...scene.root,
    elements: scene.elements.map((entry) => entry.raw),
  });
}

/** 按 id 改一个元素（patch 合并进 raw 后重新归一化）；找不到时原样返回同一对象。 */
export function withElement(
  scene: ExcalidrawScene,
  id: string,
  patch: Record<string, unknown>,
): ExcalidrawScene {
  let changed = false;
  const elements = scene.elements.map((entry) => {
    if (entry.id !== id) return entry;
    changed = true;
    return readEntry({ ...entry.raw, ...patch });
  });
  return changed ? { ...scene, elements } : scene;
}

/** 按 id 删一个元素。 */
export function removeElement(scene: ExcalidrawScene, id: string): ExcalidrawScene {
  return { ...scene, elements: scene.elements.filter((entry) => entry.id !== id) };
}

/** 追加一个元素（新元素对象直接进 raw 列表）。 */
export function appendElement(
  scene: ExcalidrawScene,
  raw: Record<string, unknown>,
): ExcalidrawScene {
  return { ...scene, elements: [...scene.elements, readEntry(raw)] };
}

/** 随机 id：新元素的 id 在画布内唯一即可，不必与 Excalidraw 的命名对齐。 */
export function newElementId(prefix = 'ti'): string {
  return prefix + '-' + Math.random().toString(36).slice(2, 10);
}
