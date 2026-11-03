// 屏幕帧的判据：变化分算得对不对、留帧判据选得对不对。
import { describe, expect, it } from 'vitest';
import {
  CUT_ABS,
  SCAN_H,
  SCAN_W,
  createFrameScorer,
  createFrameSelector,
  type WatchFrame,
} from './screen-frames';

/** 一整片纯色的画面。 */
function solid(width: number, height: number, rgb: [number, number, number]): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgb[0];
    data[i + 1] = rgb[1];
    data[i + 2] = rgb[2];
    data[i + 3] = 255;
  }
  return data;
}

/** 判据用的帧：hsv 固定，按需要微调以避开跨帧去重。 */
function frame(time: number, score: number | null, tone = 0): WatchFrame<number> {
  const hsv = new Float32Array(SCAN_W * SCAN_H * 3);
  hsv.fill(tone);
  return { time, score, hsv, payload: time };
}

describe('变化分', () => {
  it('第一帧没有前帧可比，分数是 null', () => {
    const scorer = createFrameScorer();
    expect(scorer.sample(solid(320, 200, [0, 0, 0]), 320, 200).score).toBeNull();
  });

  it('画面没变，分数接近零', () => {
    const scorer = createFrameScorer();
    const frame1 = solid(320, 200, [40, 60, 80]);
    scorer.sample(frame1, 320, 200);
    expect(scorer.sample(frame1, 320, 200).score).toBeLessThan(0.001);
  });

  it('画面整个换掉，分数很大（够过硬切的地板）', () => {
    const scorer = createFrameScorer();
    scorer.sample(solid(320, 200, [0, 0, 0]), 320, 200);
    const score = scorer.sample(solid(320, 200, [255, 255, 255]), 320, 200).score ?? 0;
    expect(score).toBeGreaterThan(CUT_ABS * 5);
  });

  it('色相按环形算：跨 0 度的两种颜色不算变化', () => {
    const scorer = createFrameScorer();
    // 色相 355° 与 5°：线性色相差 350°，环形只差 10°。
    scorer.sample(solid(320, 200, [255, 0, 21]), 320, 200);
    const score = scorer.sample(solid(320, 200, [255, 21, 0]), 320, 200).score ?? 0;
    expect(score).toBeLessThan(CUT_ABS);

    // 对照：真正差了 180° 的色相仍然算大变化（说明上面那一下不是被降权蒙混过去的）。
    const far = createFrameScorer();
    far.sample(solid(320, 200, [255, 21, 0]), 320, 200);
    expect(far.sample(solid(320, 200, [0, 21, 255]), 320, 200).score ?? 0).toBeGreaterThan(CUT_ABS);
  });
});

describe('留帧判据', () => {
  it('第一帧留下来当基准', () => {
    const selector = createFrameSelector();
    expect(selector.push(frame(0, null))).toEqual({ keep: true, reason: 'start' });
  });

  it('画面突变留一帧（硬切）', () => {
    const selector = createFrameSelector();
    selector.push(frame(0, null));
    selector.push(frame(1, 50));
    // 判定滞后一帧：尖峰要下一帧确认。
    expect(selector.push(frame(2, 1))).toEqual({ keep: true, reason: 'cut' });
  });

  it('持续变化不会被切成一块块（尖峰要下一帧确认）', () => {
    const selector = createFrameSelector();
    selector.push(frame(0, null));
    selector.push(frame(1, 50));
    expect(selector.push(frame(2, 50))?.keep).toBe(false);
  });

  it('变化不够大就不留（地板拦下）', () => {
    const selector = createFrameSelector();
    selector.push(frame(0, null));
    selector.push(frame(1, 3));
    expect(selector.push(frame(2, 1))?.keep).toBe(false);
  });

  it('中等强度的持续变化攒够量出一个采样点', () => {
    const selector = createFrameSelector({ dupMin: 0 });
    selector.push(frame(0, null));
    // 每帧 12 分，阈值是 4 × 12fps × 3秒 = 144 分 → 第 12 帧攒够。
    let decision = null;
    for (let index = 1; index <= 13; index += 1) {
      decision = selector.push(frame(index, 12, index));
    }
    expect(decision).toEqual({ keep: true, reason: 'mark' });
  });

  it('跟上一张留下的帧太像就不留（跨帧去重）', () => {
    const selector = createFrameSelector();
    selector.push(frame(0, null));
    let decision = null;
    for (let index = 1; index <= 13; index += 1) decision = selector.push(frame(index, 12));
    expect(decision?.keep).toBe(false);
  });

  it('很久没出图就补一张（兜底）', () => {
    const selector = createFrameSelector();
    selector.push(frame(0, null));
    selector.push(frame(1, 1));
    expect(selector.push(frame(2, 1))?.keep).toBe(false);
    // 判定滞后一帧：第 20 帧的判定要等第 21 帧到来才给出。
    selector.push(frame(20, 1));
    expect(selector.push(frame(21, 1))).toEqual({ keep: true, reason: 'floor' });
  });

  it('收尾时判定最后一帧', () => {
    const selector = createFrameSelector();
    selector.push(frame(0, null));
    selector.push(frame(1, 50));
    expect(selector.flush()).toEqual({ keep: true, reason: 'cut' });
  });
});
