/**
 * 区域截图覆盖层：整屏截图铺底 → 拖拽框选 → 标注重点 → 合成一张 PNG 交回主进程。
 *
 * 为什么全在这里做：canvas 只有渲染进程有，裁剪、画笔、撤销都在这一层，
 * 主进程只负责抓图与落盘（见 src/main/agent/screen-region.ts）。
 */
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Brush, Check, Eraser, RectangleHorizontal, RotateCcw, Undo2, X } from 'lucide-react';
import { cn } from '../../lib/utils';
import { LOUPE_SIZE, LOUPE_ZOOM, loupeBox, loupeSource, pixelAt, toHex } from './loupe';
import { useI18n } from '../../app/i18n';

type MarkColor = 'red' | 'yellow' | 'blue';
type Tool = 'brush' | 'rect';

interface Point {
  x: number;
  y: number;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Mark =
  | { kind: 'brush'; color: MarkColor; points: Point[] }
  | { kind: 'rect'; color: MarkColor; rect: Rect };

type Drag =
  | { kind: 'select'; start: Point; last: Point }
  | { kind: 'resize'; corner: string; origin: Rect; last: Point }
  | { kind: 'brush'; color: MarkColor; points: Point[]; last: Point }
  | { kind: 'rect'; color: MarkColor; start: Point; last: Point };

/** 覆盖层与主进程之间的桥（由 preload 注入）。 */
interface OverlayState {
  image: string;
  imageWidth: number;
  imageHeight: number;
  scale: number;
}

interface OverlayPayload {
  png: string;
  region: Rect;
}

interface ScreenRegionBridge {
  ready: () => void;
  onState: (listener: (state: OverlayState) => void) => () => void;
  submit: (payload: OverlayPayload) => Promise<boolean>;
  cancel: () => void;
}

declare global {
  interface Window {
    /** preload 注入的覆盖层桥；preload 没加载上时是 undefined。 */
    tiScreenRegion?: ScreenRegionBridge;
  }
}

const MARK_COLORS: Record<MarkColor, string> = {
  red: '#ef4444',
  yellow: '#eab308',
  blue: '#3b82f6',
};

/** 选区小于这个尺寸就当没选：误点一下不该产出一张空图。 */
const MIN_SELECTION = 6;
/** 四角手柄的命中半径（CSS 像素）。 */
const HANDLE_HIT = 10;

/** 两个角点之间的矩形（宽高取正）。 */
function normalize(first: Point, second: Point): Rect {
  return {
    x: Math.min(first.x, second.x),
    y: Math.min(first.y, second.y),
    width: Math.abs(second.x - first.x),
    height: Math.abs(second.y - first.y),
  };
}

function inside(rect: Rect, point: Point): boolean {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}

/** 四角手柄：返回被点中的那个角，没有就 null。 */
function cornerAt(rect: Rect, point: Point): string | null {
  const corners: [string, number, number][] = [
    ['nw', rect.x, rect.y],
    ['ne', rect.x + rect.width, rect.y],
    ['sw', rect.x, rect.y + rect.height],
    ['se', rect.x + rect.width, rect.y + rect.height],
  ];
  for (const [name, x, y] of corners)
    if (Math.abs(point.x - x) <= HANDLE_HIT && Math.abs(point.y - y) <= HANDLE_HIT) return name;
  return null;
}

/** 拖角改选区：被拖的角跟着鼠标，对角不动。 */
function resizeRect(origin: Rect, corner: string, point: Point): Rect {
  const right = origin.x + origin.width;
  const bottom = origin.y + origin.height;
  const anchors: Record<string, [Point, Point]> = {
    nw: [{ x: right, y: bottom }, point],
    ne: [{ x: origin.x, y: bottom }, point],
    sw: [{ x: right, y: origin.y }, point],
    se: [{ x: origin.x, y: origin.y }, point],
  };
  const [anchor, moving] = anchors[corner] ?? anchors.se!;
  return normalize(anchor, moving);
}

/** 标注画在画布上；合成时用同一个函数，只是坐标系不同。 */
function drawMarks(ctx: CanvasRenderingContext2D, marks: Mark[]): void {
  for (const mark of marks) {
    ctx.strokeStyle = MARK_COLORS[mark.color];
    ctx.lineWidth = mark.kind === 'brush' ? 3 : 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (mark.kind === 'brush') {
      const [first, ...rest] = mark.points;
      if (!first) continue;
      ctx.moveTo(first.x, first.y);
      if (rest.length === 0) ctx.lineTo(first.x + 0.01, first.y);
      for (const point of rest) ctx.lineTo(point.x, point.y);
    } else {
      ctx.rect(mark.rect.x, mark.rect.y, mark.rect.width, mark.rect.height);
    }
    ctx.stroke();
  }
}

export function RegionOverlay() {
  const { t } = useI18n();
  const [shot, setShot] = useState<OverlayState | null>(null);
  const [region, setRegion] = useState<Rect | null>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [draft, setDraft] = useState<Mark | null>(null);
  const [tool, setTool] = useState<Tool>('brush');
  const [color, setColor] = useState<MarkColor>('red');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const regionRef = useRef<Rect | null>(null);
  const dragRef = useRef<Drag | null>(null);
  // 取样画布只建一次：每次截图换一张图时按 image 内容判断是否要重建。
  const sampleRef = useRef<HTMLCanvasElement | null>(null);
  const sampleKeyRef = useRef<string | null>(null);
  const [hover, setHover] = useState<Point | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  /** 光标那一像素的颜色；图还没 decode 完就返回 null（下次移动再试）。 */
  const sampleImageAt = (point: Point): string | null => {
    const image = imageRef.current;
    if (!shot || !image || !image.complete) return null;
    if (!sampleRef.current || sampleKeyRef.current !== shot.image) {
      const canvas = document.createElement('canvas');
      canvas.width = shot.imageWidth;
      canvas.height = shot.imageHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) return null;
      context.drawImage(image, 0, 0);
      sampleRef.current = canvas;
      sampleKeyRef.current = shot.image;
    }
    const context = sampleRef.current.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    const pixel = pixelAt(point, shot.scale, shot.imageWidth, shot.imageHeight);
    const data = context.getImageData(pixel.x, pixel.y, 1, 1).data;
    return toHex(data[0] ?? 0, data[1] ?? 0, data[2] ?? 0);
  };

  const updateRegion = (next: Rect | null) => {
    regionRef.current = next;
    setRegion(next);
  };

  useEffect(() => {
    const bridge = window.tiScreenRegion;
    // preload 没加载上（接线漏了）就关窗：留着白屏覆盖层比报错更糟。
    if (!bridge) {
      window.close();
      return;
    }
    const unsubscribe = bridge.onState((state) => setShot(state));
    bridge.ready();
    return unsubscribe;
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') window.tiScreenRegion?.cancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // 画布是屏幕坐标（DIP），标注画在同一套坐标里；合成时再换算成图片像素。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = window.devicePixelRatio || 1;
    const width = window.innerWidth;
    const height = window.innerHeight;
    // 只在尺寸变了才重设：赋值 canvas.width 会重新分配整屏后备缓冲并清空画布，
    // 而这段 effect 每次鼠标移动都会跑（hover 在依赖里）—— 4K 屏上等于每个 pointermove
    // 重分配几十 MB，标注跟着鼠标拖会明显卡。
    const bufferWidth = Math.round(width * ratio);
    const bufferHeight = Math.round(height * ratio);
    if (canvas.width !== bufferWidth || canvas.height !== bufferHeight) {
      canvas.width = bufferWidth;
      canvas.height = bufferHeight;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    // 放大镜画在最后，压在所有内容之上：光标处放大，同时给出准星下的颜色。
    const drawLoupe = () => {
      const sample = sampleRef.current;
      if (!hover || !shot || !sample) return;
      const box = loupeBox(hover, LOUPE_SIZE, width, height);
      const source = loupeSource(hover, shot.scale, LOUPE_ZOOM, LOUPE_SIZE);
      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
      ctx.fillRect(box.x - 2, box.y - 2, box.size + 4, box.size + 4);
      ctx.drawImage(
        sample,
        source.sx,
        source.sy,
        source.sw,
        source.sh,
        box.x,
        box.y,
        box.size,
        box.size,
      );
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = 1;
      ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.size - 1, box.size - 1);
      // 十字准星落在正被放大的那个像素上。
      ctx.beginPath();
      ctx.moveTo(box.x + box.size / 2, box.y);
      ctx.lineTo(box.x + box.size / 2, box.y + box.size);
      ctx.moveTo(box.x, box.y + box.size / 2);
      ctx.lineTo(box.x + box.size, box.y + box.size / 2);
      ctx.stroke();
      ctx.imageSmoothingEnabled = true;
    };
    const current = region;
    // 还没框选时也要压一层淡暗色：否则覆盖层显示的画面和真实屏幕一模一样，
    // 用户点完截图按钮看不出任何变化，会以为功能没反应。
    if (!current) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
      ctx.fillRect(0, 0, width, height);
      drawLoupe();
      return;
    }
    // 选区外压暗：框住的地方一眼就清楚。
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillRect(current.x, current.y, current.width, current.height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(
      current.x + 0.75,
      current.y + 0.75,
      Math.max(0, current.width - 1.5),
      Math.max(0, current.height - 1.5),
    );
    ctx.fillStyle = '#ffffff';
    const handles: [number, number][] = [
      [current.x, current.y],
      [current.x + current.width, current.y],
      [current.x, current.y + current.height],
      [current.x + current.width, current.y + current.height],
    ];
    for (const [x, y] of handles) ctx.fillRect(x - 4, y - 4, 8, 8);
    // 标注只画在选区内。
    ctx.save();
    ctx.beginPath();
    ctx.rect(current.x, current.y, current.width, current.height);
    ctx.clip();
    drawMarks(ctx, marks);
    if (draft) drawMarks(ctx, [draft]);
    ctx.restore();
    drawLoupe();
  }, [region, marks, draft, hover, shot]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const point = { x: event.clientX, y: event.clientY };
    const current = regionRef.current;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (current) {
      const corner = cornerAt(current, point);
      if (corner) {
        dragRef.current = { kind: 'resize', corner, origin: current, last: point };
        return;
      }
      if (inside(current, point)) {
        dragRef.current =
          tool === 'brush'
            ? { kind: 'brush', color, points: [point], last: point }
            : { kind: 'rect', color, start: point, last: point };
        return;
      }
    }
    // 选区外按下 = 重新框选：旧标注跟旧选区一起作废。
    setMarks([]);
    setDraft(null);
    updateRegion({ x: point.x, y: point.y, width: 0, height: 0 });
    dragRef.current = { kind: 'select', start: point, last: point };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const point = { x: event.clientX, y: event.clientY };
    // 没在拖拽时也跟一下光标：放大镜与取色就靠这条路径。
    setHover(point);
    const hex = sampleImageAt(point);
    if (hex) setPicked(hex);
    const drag = dragRef.current;
    if (!drag) return;
    drag.last = point;
    if (drag.kind === 'select') {
      updateRegion(normalize(drag.start, point));
      return;
    }
    if (drag.kind === 'resize') {
      updateRegion(resizeRect(drag.origin, drag.corner, point));
      return;
    }
    if (drag.kind === 'brush') {
      drag.points.push(point);
      setDraft({ kind: 'brush', color: drag.color, points: [...drag.points] });
      return;
    }
    setDraft({ kind: 'rect', color: drag.color, rect: normalize(drag.start, point) });
  };

  const handlePointerUp = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    if (drag.kind === 'select' || drag.kind === 'resize') {
      const current = regionRef.current;
      if (current && (current.width < MIN_SELECTION || current.height < MIN_SELECTION)) {
        updateRegion(null);
        setMarks([]);
      }
      return;
    }
    if (drag.kind === 'brush')
      setMarks((list) => [...list, { kind: 'brush', color: drag.color, points: drag.points }]);
    else
      setMarks((list) => [
        ...list,
        { kind: 'rect', color: drag.color, rect: normalize(drag.start, drag.last) },
      ]);
    setDraft(null);
  };

  /** 选区 + 标注合成一张 PNG：只含选区内容，坐标换算到图片像素。 */
  const composite = (): OverlayPayload | null => {
    const image = imageRef.current;
    if (!shot || !image || !image.complete || !regionRef.current) return null;
    const scale = shot.scale;
    const current = regionRef.current;
    const x = Math.max(0, Math.min(Math.round(current.x * scale), shot.imageWidth));
    const y = Math.max(0, Math.min(Math.round(current.y * scale), shot.imageHeight));
    const width = Math.max(0, Math.min(Math.round(current.width * scale), shot.imageWidth - x));
    const height = Math.max(0, Math.min(Math.round(current.height * scale), shot.imageHeight - y));
    if (width < 1 || height < 1) return null;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(image, x, y, width, height, 0, 0, width, height);
    ctx.save();
    ctx.scale(scale, scale);
    ctx.translate(-x / scale, -y / scale);
    drawMarks(ctx, marks);
    ctx.restore();
    const dataUrl = canvas.toDataURL('image/png');
    return {
      png: dataUrl.slice(dataUrl.indexOf(',') + 1),
      region: { x, y, width, height },
    };
  };

  const canInsert =
    region !== null && region.width >= MIN_SELECTION && region.height >= MIN_SELECTION;

  return (
    <div className="relative h-full w-full overflow-hidden">
      {shot && (
        <img
          alt=""
          className="absolute inset-0 size-full object-fill"
          draggable={false}
          ref={imageRef}
          src={shot.image}
        />
      )}
      <canvas
        className="absolute inset-0 size-full cursor-crosshair"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        ref={canvasRef}
        style={{ touchAction: 'none' }}
      />
      {picked ? (
        <div className="absolute right-4 top-6">
          <button
            className="pointer-events-auto flex items-center gap-1.5 rounded-card bg-surface/95 px-2 py-1 text-ink shadow-raised"
            onClick={() => void navigator.clipboard.writeText(picked)}
            title={t('screenRegion.copyColor', '复制颜色 {{0}}', { 0: picked })}
            type="button"
          >
            <span
              className="size-3.5 rounded-full border border-line"
              style={{ background: picked }}
            />
            <span className="font-mono text-2xs">{picked}</span>
          </button>
        </div>
      ) : null}
      <div className="pointer-events-none absolute inset-x-0 top-6 flex justify-center px-4">
        <p className="rounded-card bg-surface/95 px-3 py-1.5 text-13 text-ink shadow-raised">
          {region
            ? t('screenRegion.hintSelected', '拖动四角调整大小，在选区外拖拽可重新框选')
            : t('screenRegion.hint', '按住鼠标拖拽框选区域，Esc 取消')}
        </p>
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-6 flex justify-center px-4">
        <div className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-card border border-line bg-surface/95 px-2 py-1.5 shadow-raised">
          <ToolButton
            active={tool === 'brush'}
            label={t('screenRegion.brush', '画笔')}
            onClick={() => setTool('brush')}
          >
            <Brush />
          </ToolButton>
          <ToolButton
            active={tool === 'rect'}
            label={t('screenRegion.rect', '矩形')}
            onClick={() => setTool('rect')}
          >
            <RectangleHorizontal />
          </ToolButton>
          <span className="mx-1 h-5 w-px bg-line" />
          <ToolButton
            active={color === 'red'}
            label={t('screenRegion.colorRed', '红色')}
            onClick={() => setColor('red')}
          >
            <span className="size-3.5 rounded-full" style={{ background: MARK_COLORS.red }} />
          </ToolButton>
          <ToolButton
            active={color === 'yellow'}
            label={t('screenRegion.colorYellow', '黄色')}
            onClick={() => setColor('yellow')}
          >
            <span className="size-3.5 rounded-full" style={{ background: MARK_COLORS.yellow }} />
          </ToolButton>
          <ToolButton
            active={color === 'blue'}
            label={t('screenRegion.colorBlue', '蓝色')}
            onClick={() => setColor('blue')}
          >
            <span className="size-3.5 rounded-full" style={{ background: MARK_COLORS.blue }} />
          </ToolButton>
          <span className="mx-1 h-5 w-px bg-line" />
          <ToolButton
            disabled={marks.length === 0}
            label={t('screenRegion.undo', '撤销')}
            onClick={() => setMarks((list) => list.slice(0, -1))}
          >
            <Undo2 />
          </ToolButton>
          <ToolButton
            disabled={marks.length === 0}
            label={t('screenRegion.clear', '清空标注')}
            onClick={() => setMarks([])}
          >
            <Eraser />
          </ToolButton>
          <ToolButton
            label={t('screenRegion.reselect', '重新框选')}
            onClick={() => {
              updateRegion(null);
              setMarks([]);
              setDraft(null);
            }}
          >
            <RotateCcw />
          </ToolButton>
          <span className="mx-1 h-5 w-px bg-line" />
          <ToolButton
            label={t('screenRegion.cancel', '取消')}
            onClick={() => window.tiScreenRegion?.cancel()}
          >
            <X />
          </ToolButton>
          <button
            className="flex h-7 items-center gap-1 rounded-control bg-ink px-2.5 text-xs font-medium text-surface transition-opacity duration-150 hover:opacity-90 disabled:pointer-events-none disabled:opacity-50"
            disabled={!canInsert}
            onClick={() => {
              const payload = composite();
              if (payload) void window.tiScreenRegion?.submit(payload);
            }}
            type="button"
          >
            <Check className="size-3.5" />
            {t('screenRegion.insert', '插入对话')}
          </button>
        </div>
      </div>
    </div>
  );
}

function ToolButton({
  active = false,
  children,
  disabled = false,
  label,
  onClick,
}: {
  active?: boolean;
  children: ReactNode;
  disabled?: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      aria-label={label}
      className={cn(
        'flex size-7 items-center justify-center rounded-control transition-colors duration-150',
        '[&_svg]:size-4',
        active ? 'bg-ink text-surface' : 'text-ink-2 hover:bg-hover hover:text-ink',
        disabled && 'pointer-events-none opacity-40',
      )}
      disabled={disabled}
      onClick={onClick}
      title={label}
      type="button"
    >
      {children}
    </button>
  );
}
