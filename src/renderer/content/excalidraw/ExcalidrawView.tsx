// .excalidraw 画布查看与编辑：SVG 渲染 + 增删/拖动/文字编辑，保存时把改动的 JSON 原样写回。
// 未知元素类型与未编辑字段不碰：画布往返 Excalidraw 不丢数据。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Circle,
  Eraser,
  LoaderCircle,
  MousePointer2,
  Save,
  Square,
  Type,
} from 'lucide-react';
import { Button } from '../../components/ui/button';
import { cn } from '../../lib/utils';
import { t } from '../../app/i18n';
import {
  appendElement,
  entryBounds,
  EXCALIDRAW_FONT_SIZE,
  newElementId,
  parseExcalidraw,
  removeElement,
  sceneBounds,
  serializeExcalidraw,
  withElement,
  type ExcalidrawEntry,
  type ExcalidrawScene,
} from './excalidraw-format';

type ToolId = 'select' | 'rectangle' | 'ellipse' | 'line' | 'arrow' | 'text';

const STROKE = '#1e1e1e';
const NEW_STROKE = '#1971c2';
const PAD = 40;
const MIN_SIZE = 3;
/** 文字元素的最小可点/可视范围：width 为 0 的空文本也要能点中。 */
const TEXT_MIN_BOX = 120;

interface Draft {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface DragState {
  id: string;
  /** 抓取点相对元素原点的偏移：拖动时按它保持落点不跳。 */
  offsetX: number;
  offsetY: number;
}

interface EditBox {
  /** 已有文字元素时是其 id；新建文字时为 null。 */
  id: string | null;
  value: string;
  x: number;
  y: number;
}

/** 画布坐标：svg 元素内的 clientX/Y → 元素坐标。 */
function toScene(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
  box: { minX: number; minY: number; width: number; height: number },
  pxWidth: number,
  pxHeight: number,
): { x: number; y: number } {
  const rect = svg.getBoundingClientRect();
  return {
    x: box.minX + ((clientX - rect.left) / pxWidth) * box.width,
    y: box.minY + ((clientY - rect.top) / pxHeight) * box.height,
  };
}

/** 倒序命中检测：后画的元素在上层。 */
function hitTest(elements: ExcalidrawEntry[], x: number, y: number): ExcalidrawEntry | null {
  for (let index = elements.length - 1; index >= 0; index -= 1) {
    const entry = elements[index];
    if (!entry) continue;
    const box = entryBounds(entry);
    if (x >= box.minX - 3 && x <= box.maxX + 3 && y >= box.minY - 3 && y <= box.maxY + 3)
      return entry;
  }
  return null;
}

/** 元素形状的 SVG 几何（在 group 的 translate(x,y) 坐标系里画；angle 绕中心旋转）。 */
function Shape({ entry }: { entry: ExcalidrawEntry }) {
  const { type, width, height, points, strokeColor, backgroundColor, strokeWidth, opacity } = entry;
  const fill = backgroundColor === 'transparent' ? 'none' : backgroundColor;
  const paint = {
    stroke: strokeColor,
    strokeWidth: Math.max(0.5, strokeWidth),
    fillOpacity: opacity / 100,
    strokeOpacity: opacity / 100,
    strokeLinejoin: 'round' as const,
    strokeLinecap: 'round' as const,
  };
  switch (type) {
    case 'rectangle':
      return <rect x={0} y={0} width={width} height={height} fill={fill} {...paint} />;
    case 'ellipse':
      return (
        <ellipse
          cx={width / 2}
          cy={height / 2}
          rx={Math.max(0, width / 2)}
          ry={Math.max(0, height / 2)}
          fill={fill}
          {...paint}
        />
      );
    case 'diamond':
      return (
        <polygon
          points={[
            '0,' + height / 2,
            width / 2 + ',0',
            width + ',' + height / 2,
            width / 2 + ',' + height,
          ].join(' ')}
          fill={fill}
          {...paint}
        />
      );
    case 'line':
    case 'arrow': {
      const pts =
        points ??
        ([
          [0, 0],
          [width, height],
        ] as Array<[number, number]>);
      const d = pts.map((p, index) => (index === 0 ? 'M ' : 'L ') + p[0] + ' ' + p[1]).join(' ');
      const end = (pts.length > 1 ? pts[pts.length - 1] : undefined) ?? [width, height];
      return (
        <g>
          <path d={d} fill="none" {...paint} />
          {type === 'arrow' && (
            <path
              d={
                'M ' +
                (end[0] - 8) +
                ' ' +
                (end[1] - 8) +
                ' L ' +
                end[0] +
                ' ' +
                end[1] +
                ' L ' +
                (end[0] - 8) +
                ' ' +
                (end[1] + 8)
              }
              fill="none"
              {...paint}
            />
          )}
        </g>
      );
    }
    case 'freedraw': {
      if (!points || points.length < 2) return null;
      const d = points.map((p, index) => (index === 0 ? 'M ' : 'L ') + p[0] + ' ' + p[1]).join(' ');
      return <path d={d} fill="none" {...paint} />;
    }
    case 'text': {
      const fontSize =
        typeof entry.raw.fontSize === 'number' ? entry.raw.fontSize : EXCALIDRAW_FONT_SIZE;
      const boxWidth = Math.max(width, TEXT_MIN_BOX);
      const boxHeight = Math.max(height, fontSize * 1.4);
      return (
        <foreignObject x={0} y={0} width={boxWidth} height={boxHeight} overflow="visible">
          <div
            style={{
              width: boxWidth,
              minHeight: boxHeight,
              fontFamily: 'var(--font-sans, sans-serif)',
              fontSize,
              lineHeight: 1.4,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              color: strokeColor,
            }}
          >
            {entry.text}
          </div>
        </foreignObject>
      );
    }
    default:
      return null;
  }
}

/** 新建元素的 raw 对象（矩形类与线/箭头两类分叉）。 */
function draftRaw(draft: Draft, type: ToolId): Record<string, unknown> {
  const x = Math.min(draft.x1, draft.x2);
  const y = Math.min(draft.y1, draft.y2);
  const width = Math.abs(draft.x2 - draft.x1);
  const height = Math.abs(draft.y2 - draft.y1);
  const base = {
    id: newElementId(),
    type,
    x,
    y,
    strokeColor: NEW_STROKE,
    strokeWidth: 2,
    opacity: 100,
  };
  if (type === 'line' || type === 'arrow')
    return {
      ...base,
      width,
      height,
      points: [
        [0, 0],
        [width, height],
      ],
    };
  return { ...base, width, height, backgroundColor: 'transparent' };
}

export function ExcalidrawView({
  filename,
  text,
  readOnly = false,
  onSave,
}: {
  filename: string;
  text: string;
  /** 远端等只读来源：不显示编辑工具栏。 */
  readOnly?: boolean;
  onSave?: (text: string) => Promise<void> | void;
}) {
  const initial = useMemo(() => parseExcalidraw(text), [text]);
  const [scene, setScene] = useState<ExcalidrawScene | null>(initial);
  const [tool, setTool] = useState<ToolId>('select');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<EditBox | null>(null);
  const [scale, setScale] = useState(1);
  const svgRef = useRef<SVGSVGElement | null>(null);

  // 外部文本变化（预览重读/换笔记）整体重解析。
  useEffect(() => {
    setScene(parseExcalidraw(text));
    setSelectedId(null);
    setDirty(false);
    setEditing(null);
    setDrag(null);
    setDraft(null);
    setTool('select');
  }, [text]);

  const box = useMemo(() => {
    if (!scene) return null;
    const bounds = sceneBounds(scene);
    return {
      minX: bounds.minX - PAD,
      minY: bounds.minY - PAD,
      width: bounds.maxX - bounds.minX + PAD * 2,
      height: bounds.maxY - bounds.minY + PAD * 2,
    };
  }, [scene]);

  const pxWidth = box ? box.width * scale : 0;
  const pxHeight = box ? box.height * scale : 0;

  const pointerScene = useCallback(
    (event: { clientX: number; clientY: number }) => {
      const svg = svgRef.current;
      if (!svg || !box) return null;
      return toScene(svg, event.clientX, event.clientY, box, pxWidth, pxHeight);
    },
    [box, pxWidth, pxHeight],
  );

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<SVGSVGElement>) => {
      if (!scene || !box) return;
      const point = pointerScene(event);
      if (!point) return;
      setEditing(null);
      if (tool === 'select') {
        const hit = hitTest(scene.elements, point.x, point.y);
        if (hit) {
          setSelectedId(hit.id);
          setDrag({
            id: hit.id,
            offsetX: point.x - hit.x,
            offsetY: point.y - hit.y,
          });
        } else {
          setSelectedId(null);
        }
        return;
      }
      if (tool === 'text') {
        setEditing({ id: null, value: '', x: point.x, y: point.y });
        return;
      }
      setDraft({ x1: point.x, y1: point.y, x2: point.x, y2: point.y });
    },
    [scene, box, tool, pointerScene],
  );

  // 拖动与拖画跟随 pointer：挂在 window 上，光标移出 svg 也不断。
  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const point = pointerScene(event);
      if (!point) return;
      if (drag) {
        setScene((current) =>
          current
            ? withElement(current, drag.id, {
                x: point.x - drag.offsetX,
                y: point.y - drag.offsetY,
              })
            : current,
        );
      }
      if (draft)
        setDraft((current) => (current ? { ...current, x2: point.x, y2: point.y } : current));
    };
    const onUp = () => {
      setDrag((current) => {
        if (current) setDirty(true);
        return null;
      });
      setDraft((current) => {
        if (!current) return current;
        if (
          Math.abs(current.x2 - current.x1) < MIN_SIZE &&
          Math.abs(current.y2 - current.y1) < MIN_SIZE
        )
          return null;
        setScene((currentScene) =>
          currentScene ? appendElement(currentScene, draftRaw(current, tool)) : currentScene,
        );
        setDirty(true);
        return null;
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [drag, draft, tool, pointerScene]);

  // 删除键：选中元素且不在文字编辑里时删除。
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (editing) return;
      if (selectedId && (event.key === 'Delete' || event.key === 'Backspace')) {
        event.preventDefault();
        setScene((current) => (current ? removeElement(current, selectedId) : current));
        setSelectedId(null);
        setDirty(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing, selectedId]);

  // 双击已有文字：进入编辑。
  const handleDoubleClick = useCallback(
    (event: React.MouseEvent<SVGSVGElement>) => {
      if (tool !== 'select' || !scene || !box) return;
      const point = pointerScene(event);
      if (!point) return;
      const hit = hitTest(scene.elements, point.x, point.y);
      if (hit && hit.type === 'text')
        setEditing({ id: hit.id, value: hit.text, x: hit.x, y: hit.y });
    },
    [tool, scene, box, pointerScene],
  );

  const commitText = useCallback(() => {
    if (!editing) return;
    const value = editing.value;
    setScene((current) => {
      if (!current) return current;
      if (editing.id) {
        return value.trim() === ''
          ? removeElement(current, editing.id)
          : withElement(current, editing.id, { text: value });
      }
      if (value.trim() === '') return current;
      return appendElement(current, {
        id: newElementId(),
        type: 'text',
        x: editing.x,
        y: editing.y,
        width: 240,
        height: 32,
        text: value,
        fontSize: EXCALIDRAW_FONT_SIZE,
        strokeColor: STROKE,
        opacity: 100,
      });
    });
    setDirty(true);
    setEditing(null);
  }, [editing]);

  const save = useCallback(async () => {
    if (!scene || !onSave || !dirty || saving) return;
    setSaving(true);
    try {
      await onSave(serializeExcalidraw(scene));
      setDirty(false);
    } finally {
      setSaving(false);
    }
  }, [scene, onSave, dirty, saving]);

  if (!scene || !box)
    return (
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center p-6 text-13 text-ink-3">
        {t('excalidraw.invalid', '这不是一个可识别的 .excalidraw 画布文件')}
      </div>
    );

  const tools: Array<{ id: ToolId; icon: typeof Square; label: string }> = [
    { id: 'select', icon: MousePointer2, label: t('excalidraw.select', '选择') },
    { id: 'rectangle', icon: Square, label: t('excalidraw.rectangle', '矩形') },
    { id: 'ellipse', icon: Circle, label: t('excalidraw.ellipse', '椭圆') },
    { id: 'line', icon: ArrowRight, label: t('excalidraw.line', '直线') },
    { id: 'arrow', icon: ArrowRight, label: t('excalidraw.arrow', '箭头') },
    { id: 'text', icon: Type, label: t('excalidraw.text', '文字') },
  ];
  const selected = scene.elements.find((entry) => entry.id === selectedId) ?? null;
  const selectedBounds = selected ? entryBounds(selected) : null;

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-3">
        <span className="min-w-0 flex-1 truncate text-13 text-ink-2" title={filename}>
          {filename}
        </span>
        {!readOnly && (
          <div className="flex items-center gap-0.5">
            {tools.map(({ id, icon: Icon, label }) => (
              <Button
                key={id}
                size="icon-sm"
                variant={tool === id ? 'secondary' : 'ghost'}
                onClick={() => {
                  setTool(id);
                  setSelectedId(null);
                }}
                title={label}
                aria-label={label}
              >
                <Icon className="size-3.5" />
              </Button>
            ))}
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={() => {
                if (selectedId) {
                  setScene((current) => (current ? removeElement(current, selectedId) : current));
                  setSelectedId(null);
                  setDirty(true);
                }
              }}
              disabled={!selectedId}
              title={t('excalidraw.delete', '删除')}
              aria-label={t('excalidraw.delete', '删除')}
            >
              <Eraser className="size-3.5" />
            </Button>
            <span className="mx-1 h-5 w-px bg-line" />
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                setScale((current) => Math.min(4, Math.round(current * 1.25 * 100) / 100))
              }
              title={t('excalidraw.zoomIn', '放大')}
            >
              +
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                setScale((current) => Math.max(0.2, Math.round((current / 1.25) * 100) / 100))
              }
              title={t('excalidraw.zoomOut', '缩小')}
            >
              −
            </Button>
            {scale !== 1 && (
              <Button size="sm" variant="ghost" onClick={() => setScale(1)}>
                {Math.round(scale * 100)}%
              </Button>
            )}
            {onSave && (
              <Button
                size="sm"
                variant="default"
                onClick={() => void save()}
                disabled={!dirty || saving}
              >
                {saving ? (
                  <LoaderCircle className="size-3.5 animate-spin" />
                ) : (
                  <Save className="size-3.5" />
                )}
                {t('excalidraw.save', '保存')}
              </Button>
            )}
          </div>
        )}
      </header>
      <div className="relative min-h-0 flex-1 overflow-auto">
        <div
          className="flex min-h-full min-w-full items-start justify-center p-4"
          onWheel={(event) => {
            if (!event.ctrlKey) return;
            event.preventDefault();
            setScale((current) =>
              Math.min(4, Math.max(0.2, current + (event.deltaY < 0 ? 0.1 : -0.1))),
            );
          }}
        >
          <svg
            ref={svgRef}
            className={cn(
              'shrink-0 rounded-card border border-line bg-surface',
              tool !== 'select' && 'cursor-crosshair',
            )}
            width={pxWidth}
            height={pxHeight}
            viewBox={[box.minX, box.minY, box.width, box.height].join(' ')}
            onPointerDown={readOnly ? undefined : handlePointerDown}
            onDoubleClick={readOnly ? undefined : handleDoubleClick}
          >
            {scene.elements.map((entry, index) => {
              const rotate = entry.angle
                ? ' rotate(' +
                  (entry.angle * 180) / Math.PI +
                  ' ' +
                  entry.width / 2 +
                  ' ' +
                  entry.height / 2 +
                  ')'
                : '';
              const key = entry.id || 'auto-' + index;
              return (
                <g key={key} transform={'translate(' + entry.x + ' ' + entry.y + ')' + rotate}>
                  <Shape entry={entry} />
                </g>
              );
            })}
            {draft && tool !== 'select' && tool !== 'text' && (
              <g
                transform={
                  'translate(' +
                  Math.min(draft.x1, draft.x2) +
                  ' ' +
                  Math.min(draft.y1, draft.y2) +
                  ')'
                }
              >
                <Shape
                  entry={
                    {
                      id: '',
                      type:
                        tool === 'line'
                          ? 'line'
                          : tool === 'arrow'
                            ? 'arrow'
                            : tool === 'rectangle'
                              ? 'rectangle'
                              : 'ellipse',
                      x: 0,
                      y: 0,
                      width: Math.abs(draft.x2 - draft.x1),
                      height: Math.abs(draft.y2 - draft.y1),
                      angle: 0,
                      strokeColor: NEW_STROKE,
                      backgroundColor: 'transparent',
                      strokeWidth: 2,
                      opacity: 60,
                      text: '',
                      points: [
                        [0, 0],
                        [Math.abs(draft.x2 - draft.x1), Math.abs(draft.y2 - draft.y1)],
                      ],
                      raw: {},
                    } as ExcalidrawEntry
                  }
                />
              </g>
            )}
            {selected && selectedBounds && (
              <rect
                x={selectedBounds.minX - 3}
                y={selectedBounds.minY - 3}
                width={selectedBounds.maxX - selectedBounds.minX + 6}
                height={selectedBounds.maxY - selectedBounds.minY + 6}
                fill="none"
                stroke="#3b82f6"
                strokeWidth={1.5 / scale}
                strokeDasharray="5 4"
                pointerEvents="none"
              />
            )}
          </svg>
        </div>
        {editing && (
          <textarea
            autoFocus
            value={editing.value}
            onChange={(event) => setEditing({ ...editing, value: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                commitText();
              }
              if (event.key === 'Escape') setEditing(null);
            }}
            className="absolute z-10 rounded-control border border-accent bg-surface p-2 text-13 shadow-lg outline-none"
            style={{
              left: ((editing.x - box.minX) / box.width) * pxWidth - 4,
              top: ((editing.y - box.minY) / box.height) * pxHeight - 4,
              width: Math.max((selected?.width ?? 240) * scale, 180),
            }}
            placeholder={t('excalidraw.textPlaceholder', '画布文字')}
          />
        )}
      </div>
    </section>
  );
}
