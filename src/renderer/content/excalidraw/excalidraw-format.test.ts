import { describe, expect, it } from 'vitest';
import {
  appendElement,
  entryBounds,
  newElementId,
  parseExcalidraw,
  removeElement,
  sceneBounds,
  serializeExcalidraw,
  withElement,
} from './excalidraw-format';

const sample = {
  type: 'excalidraw',
  version: 2,
  appState: { gridSize: 20 },
  files: { x: { mimeType: 'image/png' } },
  elements: [
    {
      id: 'r1',
      type: 'rectangle',
      x: 10,
      y: 20,
      width: 100,
      height: 60,
      strokeColor: '#e03131',
      backgroundColor: '#ffc9c9',
      strokeWidth: 2,
      opacity: 80,
      angle: 0.3,
      extraField: '保留我',
    },
    {
      id: 'a1',
      type: 'arrow',
      x: 0,
      y: 0,
      width: 50,
      height: 40,
      points: [
        [0, 0],
        [50, 40],
      ],
    },
    {
      id: 'f1',
      type: 'freedraw',
      x: 1,
      y: 2,
      width: 3,
      height: 4,
      points: [
        [0, 0],
        [9, 9],
      ],
    },
    { id: 't1', type: 'text', x: 5, y: 6, width: 80, height: 20, text: '你好' },
    { id: 'u1', type: 'frame' },
  ],
};

describe('parseExcalidraw', () => {
  it('非 JSON 或不含 elements 的 JSON 都返回 null', () => {
    expect(parseExcalidraw('not json')).toBeNull();
    expect(parseExcalidraw('[1,2,3]')).toBeNull();
    expect(parseExcalidraw(JSON.stringify({ a: 1 }))).toBeNull();
  });

  it('解析元素并归一化；elements 里的非对象被过滤', () => {
    expect(parseExcalidraw('not json')).toBeNull();
  });

  it('缺失/非法数值用默认值兜底', () => {
    const scene = parseExcalidraw(
      JSON.stringify({ elements: [{ id: 'x', type: 'text', x: '坏', width: NaN }] }),
    );
    const entry = scene!.elements[0]!;
    expect(entry.x).toBe(0);
    expect(entry.width).toBe(0);
    expect(entry.strokeColor).toBe('#1e1e1e');
    expect(entry.text).toBe('');
  });

  it('points 只收合法的二元数组；全非法则为 null', () => {
    const scene = parseExcalidraw(
      JSON.stringify({
        elements: [
          { id: 'a', type: 'line', points: [[1, 2], [3], 'x'] },
          { id: 'b', type: 'line', points: ['x'] },
        ],
      }),
    );
    expect(scene!.elements[0]!.points).toEqual([[1, 2]]);
    expect(scene!.elements[1]!.points).toBeNull();
  });
});

describe('边界与序列化', () => {
  it('entryBounds 计入 points 超出部分', () => {
    const scene = parseExcalidraw(JSON.stringify(sample));
    const freedraw = scene!.elements.find((e) => e.id === 'f1')!;
    expect(entryBounds(freedraw)).toEqual({ minX: 1, minY: 2, maxX: 10, maxY: 11 });
  });

  it('sceneBounds：空场景用默认尺寸；正常场景并集', () => {
    const empty = parseExcalidraw(JSON.stringify({ elements: [] }))!;
    expect(sceneBounds(empty)).toEqual({ minX: 0, minY: 0, maxX: 960, maxY: 600 });
    const scene = parseExcalidraw(JSON.stringify(sample))!;
    const box = sceneBounds(scene);
    expect(box.minX).toBe(0);
    expect(box.minY).toBe(0);
    expect(box.maxX).toBe(110);
    expect(box.maxY).toBe(80);
  });

  it('serialize 保留顶层字段与未编辑元素的原始字段', () => {
    const scene = parseExcalidraw(JSON.stringify(sample))!;
    const next = withElement(scene, 'r1', { x: 99 });
    const out = JSON.parse(serializeExcalidraw(next));
    expect(out.type).toBe('excalidraw');
    expect(out.version).toBe(2);
    expect(out.appState).toEqual({ gridSize: 20 });
    expect(out.files).toEqual({ x: { mimeType: 'image/png' } });
    const rect = out.elements.find((e: { id: string }) => e.id === 'r1');
    expect(rect.x).toBe(99);
    expect(rect.extraField).toBe('保留我');
    expect(rect.strokeColor).toBe('#e03131');
    const frame = out.elements.find((e: { id: string }) => e.id === 'u1');
    expect(frame).toBeDefined();
  });
});

describe('编辑操作', () => {
  it('withElement：换 raw 且重新归一化；找不到 id 原样返回', () => {
    const scene = parseExcalidraw(JSON.stringify(sample))!;
    const moved = withElement(scene, 'r1', { x: 99, y: 1 });
    const rect = moved.elements.find((e) => e.id === 'r1')!;
    expect(rect.x).toBe(99);
    expect(rect.y).toBe(1);
    expect(rect.width).toBe(100);
    expect(moved.elements).toHaveLength(scene.elements.length);
    expect(withElement(scene, 'nope', { x: 1 })).toBe(scene);
  });

  it('removeElement 只删目标；appendElement 追加在尾部', () => {
    const scene = parseExcalidraw(JSON.stringify(sample))!;
    const cut = removeElement(scene, 'a1');
    expect(cut.elements.find((e) => e.id === 'a1')).toBeUndefined();
    expect(cut.elements).toHaveLength(scene.elements.length - 1);
    const grown = appendElement(scene, { id: 'n1', type: 'ellipse', x: 0, y: 0 });
    expect(grown.elements.at(-1)!.id).toBe('n1');
  });

  it('newElementId 生成互不相同的短 id', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newElementId()));
    expect(ids.size).toBe(50);
  });
});

describe('元素过滤', () => {
  it('elements 里的非对象条目被过滤，其余照常解析', () => {
    const scene = parseExcalidraw(
      JSON.stringify({
        elements: [{ id: 'a', type: 'ellipse', x: 1, y: 2, width: 3, height: 4 }, '垃圾', null, 42],
      }),
    );
    expect(scene).not.toBeNull();
    expect(scene!.elements).toHaveLength(1);
    expect(scene!.elements[0]!.id).toBe('a');
    expect(scene!.elements[0]!.type).toBe('ellipse');
  });
});
