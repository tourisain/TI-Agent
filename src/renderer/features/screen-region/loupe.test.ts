// 放大镜与取色的纯计算：贴边翻转、夹进图内、取色格式。
import { describe, expect, it } from 'vitest';
import { loupeBox, loupeSource, pixelAt, toHex } from './loupe';

describe('loupeBox', () => {
  it('默认贴在光标右下方', () => {
    expect(loupeBox({ x: 100, y: 100 }, 120, 1920, 1080)).toEqual({ x: 116, y: 116, size: 120 });
  });

  it('贴右边与下边时翻到另一侧', () => {
    const box = loupeBox({ x: 1900, y: 1060 }, 120, 1920, 1080);
    expect(box.x).toBeLessThan(1900);
    expect(box.y).toBeLessThan(1060);
  });

  it('屏幕比放大镜还小时也不越界', () => {
    expect(loupeBox({ x: 0, y: 0 }, 120, 80, 80)).toEqual({ x: 0, y: 0, size: 120 });
  });
});

describe('loupeSource', () => {
  it('取的是光标周围一小块，越放大块越小', () => {
    expect(loupeSource({ x: 100, y: 100 }, 2, 10, 120)).toEqual({
      sx: 188,
      sy: 188,
      sw: 24,
      sh: 24,
    });
    expect(loupeSource({ x: 100, y: 100 }, 2, 20, 120).sw).toBe(12);
  });
});

describe('pixelAt', () => {
  it('按缩放换算并夹在图内', () => {
    expect(pixelAt({ x: 10, y: 10 }, 2, 100, 100)).toEqual({ x: 20, y: 20 });
    expect(pixelAt({ x: 999, y: 999 }, 2, 100, 100)).toEqual({ x: 99, y: 99 });
    expect(pixelAt({ x: -5, y: -5 }, 2, 100, 100)).toEqual({ x: 0, y: 0 });
  });
});

describe('toHex', () => {
  it('补零、大写、夹到 0–255', () => {
    expect(toHex(0, 0, 0)).toBe('#000000');
    expect(toHex(255, 255, 255)).toBe('#FFFFFF');
    expect(toHex(10, 200, 300)).toBe('#0AC8FF');
    expect(toHex(-3, 1.6, 2)).toBe('#000202');
  });
});
