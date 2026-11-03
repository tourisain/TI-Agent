/**
 * 屏幕帧的判据：这一帧值不值得发给模型。
 *
 * 思路来自 dsh-see-now（Apache-2.0，SAOS-3624/dsh-see-now）：按「画面变了多少」打分，
 * 只留真的有变化的帧 —— 静止画面几乎不花 token。
 *
 * 变化分：每帧缩到 64×36 的网格（每格 4 点平均），转 HSV，与前一帧做加权绝对差。
 * 色相按环形算（同一个颜色换个角度不该算变化），低饱和像素的色相降权（灰白画面里
 * 色相基本是噪声）。
 *
 * 留帧三条判据：
 * - 地板：变化分要够大，否则不算「画面变了」；
 * - 尖峰：这一下要比前后帧大出一定倍数，否则只是缓慢变化；
 * - 积分：中等强度的持续变化要攒够量才出一个采样点。
 *
 * 地板管「变化够不够大」，尖峰管「是不是一下子」，两个都要：只有尖峰没有地板，
 * 持续运动会被切成一块块；只有地板没有尖峰，一镜到底的画面永远攒不够量。
 */

/** 扫描网格：变化分只在这个尺度上算，64×36 是实测的平衡点（小字仍然认得出变化）。 */
export const SCAN_W = 64;
export const SCAN_H = 36;

/** 变化分地板：低于它不算「画面变了」。12 是实测矩阵里的平衡点。 */
export const CUT_ABS = 12;
/** 尖峰倍率：这一下要比前后帧大出这么多倍，才算「一下子」。 */
export const CUT_SPIKE = 2.5;
/** 中等强度的变化要攒够几秒，才出一个采样点。 */
export const INTEGRAL_SECONDS = 3;
/** 变化分的基准强度：积分阈值 = 基准强度 × 帧率 × 攒的秒数。 */
export const REFERENCE_SCORE = 4;
/** 与上一张留下的帧差这么多分算重复（跨帧去重）。 */
export const DUP_MIN = 8;
/** 两次硬切之间至少隔多久（秒）。 */
export const CUT_MIN_GAP = 1;
/** 两次采样之间至少隔多久（秒）。 */
export const MARK_MIN_GAP = 1;
/**
 * 单格差异超过这个值才算「这一格明显变了」。
 *
 * 24 ≈ 三个通道平均各差 8% —— 肉眼能看出来的程度。光标抖动、时钟跳动都在这以下。
 */
export const CELL_CHANGE = 24;
/** 这么久一个采样点都没有，就补一张（兜底：画面缓变时也要让模型看得见）。 */
export const SILENT_FLOOR_SEC = 8;

/** 变化分的输入：canvas 的 getImageData 给的是 RGBA。 */
export type Rgba = Uint8ClampedArray;

export interface FrameSample {
  /** 与前一帧的变化分；第一帧没有前帧可比，是 null。 */
  score: number | null;
  /** 这一帧的 HSV（去重要用）。**是复用的缓冲**，要留就自己拷走。 */
  hsv: Float32Array;
  /**
   * 与前一帧相比「明显变化」的格子数。
   *
   * 变化分是全屏平均：小面积变化（终端多打了一行字）摊到 2304 个格子上就没了。
   * 桌面场景要的是「有多少地方动了」，所以另数一遍格子。
   */
  changed: number;
}

/** 打分器：内部记住前一帧的 HSV。 */
export interface FrameScorer {
  /** 取一帧的变化分与 HSV。 */
  sample(rgba: Rgba, width: number, height: number): FrameSample;
}

/** 把一帧缩到 64×36 的网格（每格 4 点平均）：降噪，顺带把降采样的平均做了。 */
export function gridRgb(rgba: Rgba, width: number, height: number, out: Float32Array): void {
  const sx = width / SCAN_W;
  const sy = height / SCAN_H;
  for (let gy = 0; gy < SCAN_H; gy += 1) {
    const y0 = ((gy + 0.25) * sy) | 0;
    const y1 = ((gy + 0.75) * sy) | 0;
    const r0 = y0 * width;
    const r1 = y1 * width;
    for (let gx = 0; gx < SCAN_W; gx += 1) {
      const x0 = ((gx + 0.25) * sx) | 0;
      const x1 = ((gx + 0.75) * sx) | 0;
      const a = (r0 + x0) * 4;
      const b = (r0 + x1) * 4;
      const c = (r1 + x0) * 4;
      const d = (r1 + x1) * 4;
      const i = gy * SCAN_W + gx;
      out[i * 3] = (rgba[a]! + rgba[b]! + rgba[c]! + rgba[d]!) * 0.25;
      out[i * 3 + 1] = (rgba[a + 1]! + rgba[b + 1]! + rgba[c + 1]! + rgba[d + 1]!) * 0.25;
      out[i * 3 + 2] = (rgba[a + 2]! + rgba[b + 2]! + rgba[c + 2]! + rgba[d + 2]!) * 0.25;
    }
  }
}

/** RGBA → HSV（各通道归一到 0–255，H 按角度缩放）。就地写进 out，不分配。 */
export function rgbaToHsv(rgba: Float32Array, out: Float32Array): void {
  for (let i = 0, j = 0; i < rgba.length; i += 3, j += 3) {
    const rn = rgba[i]! / 255;
    const gn = rgba[i + 1]! / 255;
    const bn = rgba[i + 2]! / 255;
    const max = rn > gn ? (rn > bn ? rn : bn) : gn > bn ? gn : bn;
    const min = rn < gn ? (rn < bn ? rn : bn) : gn < bn ? gn : bn;
    const d = max - min;
    let h = 0;
    if (d !== 0) {
      if (max === rn) h = ((gn - bn) / d) % 6;
      else if (max === gn) h = (bn - rn) / d + 2;
      else h = (rn - gn) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    out[j] = (h / 360) * 255;
    out[j + 1] = max === 0 ? 0 : (d / max) * 255;
    out[j + 2] = max * 255;
  }
}

/** 两帧 HSV 的加权绝对差均值，0–255。色相按环形处理，低饱和像素的色相降权。 */
export function scorePair(prev: Float32Array, cur: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < cur.length; i += 3) {
    const dh = Math.abs(cur[i]! - prev[i]!);
    const hueDiff = Math.min(dh, 255 - dh);
    const hueWeight = Math.min(cur[i + 1]!, prev[i + 1]!) / 255;
    sum +=
      hueDiff * hueWeight +
      Math.abs(cur[i + 1]! - prev[i + 1]!) +
      Math.abs(cur[i + 2]! - prev[i + 2]!);
  }
  return sum / ((cur.length / 3) * 3);
}

/**
 * 数「明显变化」的格子：单格差异超过阈值的算一个。
 *
 * 桌面场景用：光标移动只动 1 格、终端多打一行字动十几格 —— 用格子数分得开。
 * 单格差异与变化分用同一套加权（色相环形、低饱和降权），只是不取平均。
 */
export function countChangedCells(
  prev: Float32Array,
  cur: Float32Array,
  threshold: number,
): number {
  let changed = 0;
  for (let i = 0; i < cur.length; i += 3) {
    const dh = Math.abs(cur[i]! - prev[i]!);
    const hueDiff = Math.min(dh, 255 - dh);
    const hueWeight = Math.min(cur[i + 1]!, prev[i + 1]!) / 255;
    const difference =
      hueDiff * hueWeight +
      Math.abs(cur[i + 1]! - prev[i + 1]!) +
      Math.abs(cur[i + 2]! - prev[i + 2]!);
    if (difference >= threshold) changed += 1;
  }
  return changed;
}

export function createFrameScorer(): FrameScorer {
  const n = SCAN_W * SCAN_H;
  const rgb = new Float32Array(n * 3);
  let prev: Float32Array | null = null;
  const cur = new Float32Array(n * 3);

  return {
    sample(rgba, width, height) {
      gridRgb(rgba, width, height, rgb);
      rgbaToHsv(rgb, cur);
      const score = prev ? scorePair(prev, cur) : null;
      const changed = prev ? countChangedCells(prev, cur, CELL_CHANGE) : 0;
      if (!prev) prev = new Float32Array(n * 3);
      prev.set(cur);
      return { score, hsv: cur, changed };
    },
  };
}

/** 留帧的原因：给调试与测试看，也说明这一帧是被哪条判据留下的。 */
export type KeepReason = 'start' | 'cut' | 'cells' | 'mark' | 'floor';

export interface FrameDecision {
  keep: boolean;
  reason: KeepReason | null;
}

/** 一帧：时间戳（秒）、变化分、HSV，以及调用方自己的载荷（图片等）。 */
export interface WatchFrame<T> {
  time: number;
  /** 与前一帧的变化分；第一帧是 null。 */
  score: number | null;
  /** 与前一帧相比明显变化的格子数（桌面判据用）。 */
  changed?: number;
  hsv: Float32Array;
  payload: T;
}

export interface SelectorOptions {
  /** 采样帧率：积分阈值按它折算（阈值是固定绝对值，不跟着画面涨）。 */
  fps?: number;
  /** 变化分地板。 */
  cutAbs?: number;
  /** 尖峰倍率。 */
  cutSpike?: number;
  /** 中等强度的变化要攒够几秒。 */
  integralSeconds?: number;
  /** 与上一张留下的帧差这么多分算重复。 */
  dupMin?: number;
  /** 两次硬切之间至少隔多久（秒）。 */
  cutMinGap?: number;
  /** 两次采样之间至少隔多久（秒）。 */
  markMinGap?: number;
  /** 这么久没有采样就补一张（秒）。 */
  silentFloorSec?: number;
  /** 局部判据的门槛：明显变化的格子数达到它就算变了（0 = 不用这条判据）。 */
  cellCount?: number;
}

export interface FrameSelector<T> {
  /**
   * 喂一帧，返回**这一帧该不该留**。
   *
   * 判定滞后一帧：尖峰要下一帧才能确认（持续变化不该被切成一块块）。
   * 所以 push 返回的是**上一帧**的判定；第一帧会立刻给出判定（没有前帧可比）。
   */
  push(frame: WatchFrame<T>): FrameDecision | null;
  /** 收尾：判定最后一帧（没有下一帧，尖峰一律成立）。 */
  flush(): FrameDecision | null;
}

/**
 * 留帧判据。
 *
 * 阈值都是固定绝对值，不跟着画面强度一起涨 —— 早先版本用「阈值 ∝ 当前平均变化量」，
 * 结果画面动得越快阈值越高，退化成「固定 N 秒一帧」，那个实现被删了。
 */
export function createFrameSelector<T = unknown>(options: SelectorOptions = {}): FrameSelector<T> {
  const fps = options.fps ?? 12;
  const cutAbs = options.cutAbs ?? CUT_ABS;
  const cutSpike = options.cutSpike ?? CUT_SPIKE;
  const integralSeconds = options.integralSeconds ?? INTEGRAL_SECONDS;
  const dupMin = options.dupMin ?? DUP_MIN;
  const cutMinGap = options.cutMinGap ?? CUT_MIN_GAP;
  const markMinGap = options.markMinGap ?? MARK_MIN_GAP;
  const silentFloorSec = options.silentFloorSec ?? SILENT_FLOOR_SEC;
  const cellCount = options.cellCount ?? 0;

  const integralNeed = REFERENCE_SCORE * fps * integralSeconds;
  let prevScore: number | null = null;
  let pending: (WatchFrame<T> & { prev: number }) | null = null;
  let accumulated = 0;
  let lastCutAt = -Infinity;
  let lastKeptAt = -Infinity;
  let lastKeptHsv: Float32Array | null = null;

  /** 与上一张留下的帧太像就不留（一镜到底的画面会被雨点推着一直触发）。 */
  const isDuplicate = (hsv: Float32Array): boolean =>
    lastKeptHsv !== null && scorePair(lastKeptHsv, hsv) < dupMin;

  const keep = (frame: WatchFrame<T>): void => {
    lastKeptAt = frame.time;
    lastKeptHsv = Float32Array.from(frame.hsv);
  };

  /** 判定一帧：nextScore 是下一帧的变化分（没有下一帧就是 null，尖峰一律成立）。 */
  const decide = (
    frame: WatchFrame<T> & { prev: number },
    nextScore: number | null,
  ): FrameDecision => {
    const score = frame.score ?? 0;
    const next = nextScore ?? 0;
    const spike = nextScore === null || score > cutSpike * Math.max(1, frame.prev, next);
    if (score >= cutAbs && spike && frame.time - lastCutAt >= cutMinGap) {
      lastCutAt = frame.time;
      // 切点之后重新攒：那一帧的变化量属于「跨刀」，不算运动。
      accumulated = 0;
      keep(frame);
      return { keep: true, reason: 'cut' };
    }
    accumulated += score;
    // 局部判据：变化摊到全屏平均里没了，但「有多少格动了」还在 —— 桌面场景靠这条。
    if (
      cellCount > 0 &&
      (frame.changed ?? 0) >= cellCount &&
      frame.time - lastKeptAt >= markMinGap &&
      !isDuplicate(frame.hsv)
    ) {
      accumulated = 0;
      keep(frame);
      return { keep: true, reason: 'cells' };
    }
    if (accumulated >= integralNeed && frame.time - lastKeptAt >= markMinGap) {
      // 被去重挡掉时保留累积值：这一段的运动量已经攒够了，下一个采样点不该重新等。
      if (!isDuplicate(frame.hsv)) {
        accumulated = 0;
        keep(frame);
        return { keep: true, reason: 'mark' };
      }
    }
    if (frame.time - lastKeptAt >= silentFloorSec) {
      keep(frame);
      return { keep: true, reason: 'floor' };
    }
    return { keep: false, reason: null };
  };

  return {
    push(frame) {
      if (frame.score === null) {
        // 第一帧没有前帧可比：留下来当基准。
        keep(frame);
        return { keep: true, reason: 'start' };
      }
      const decision = pending ? decide(pending, frame.score) : null;
      pending = { ...frame, prev: prevScore ?? 0 };
      prevScore = frame.score;
      return decision;
    },
    flush() {
      if (!pending) return null;
      const decision = decide(pending, null);
      pending = null;
      return decision;
    },
  };
}
