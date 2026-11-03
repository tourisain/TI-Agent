// 拼图排布：格子按时间顺序摆，不变形。
import { describe, expect, it } from 'vitest';
import { fitRect, layoutSheet } from './screen-pack';

describe('拼图排布', () => {
  it('四帧排成 2×2，格子等大', () => {
    const layout = layoutSheet(4, 800, 500);
    expect(layout.columns).toBe(2);
    expect(layout.rows).toBe(2);
    expect(layout.cells).toHaveLength(4);
    expect(layout.cells[0]).toEqual({ index: 0, x: 0, y: 0, width: 400, height: 250 });
    expect(layout.cells[3]).toEqual({ index: 3, x: 400, y: 250, width: 400, height: 250 });
  });

  it('帧的时序不动：格子 i 放第 i 帧', () => {
    const layout = layoutSheet(5, 900, 900);
    expect(layout.cells.map((cell) => cell.index)).toEqual([0, 1, 2, 3, 4]);
    expect(layout.columns).toBe(3);
    expect(layout.rows).toBe(2);
  });

  it('格子铺满整张图，不留整格空槽', () => {
    // 六帧正好填满 3×2。
    const layout = layoutSheet(6, 900, 900);
    const covered = layout.cells.reduce((sum, cell) => sum + cell.width * cell.height, 0);
    expect(covered).toBeCloseTo(900 * 900, 5);
  });

  it('空输入不排格子', () => {
    expect(layoutSheet(0, 800, 500).cells).toHaveLength(0);
  });

  it('按源画面的比例居中放，不拉伸', () => {
    const cell = { index: 0, x: 0, y: 0, width: 400, height: 200 };
    // 源画面 100×100（正方形）放进 400×200 的格子 → 左右各留 100。
    const fitted = fitRect(cell, 100, 100);
    expect(fitted.width).toBe(200);
    expect(fitted.height).toBe(200);
    expect(fitted.x).toBe(100);
    expect(fitted.y).toBe(0);
  });

  it('源画面比格子宽就留上下空白', () => {
    const cell = { index: 0, x: 0, y: 0, width: 200, height: 200 };
    const fitted = fitRect(cell, 400, 100);
    expect(fitted.width).toBe(200);
    expect(fitted.height).toBe(50);
    expect(fitted.y).toBe(75);
  });
});
