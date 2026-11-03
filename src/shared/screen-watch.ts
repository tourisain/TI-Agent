/**
 * 看屏（实时看屏）的共享契约：主进程、采集页、工具参数读的是同一份。
 *
 * 采集页跑在离屏窗口里，主进程只收成品图（PNG 的 data URL）与元信息，
 * 两边靠这里的类型对齐。
 */

/** 信号源：整块屏幕、摄像头、还是本地视频文件。 */
export type ScreenSourceKind = 'screen' | 'camera' | 'video';

/** 采集区域（屏幕坐标，像素）。 */
export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 区域就是一块矩形；两个名字都留着，区域参数与显示器边界共用一个形状。 */
export type ScreenRegion = ScreenRect;

/**
 * 区域参数必须是有限正数：坐标会被拼进命令，脏数据不能进去。
 *
 * 与 screen_capture 共用一套 —— 两边裁的是同一块屏幕，判定的边界也该一样。
 */
export function validRegion(region: unknown): region is ScreenRegion {
  if (!region || typeof region !== 'object') return false;
  const value = region as Record<string, unknown>;
  return (
    ['x', 'y', 'width', 'height'].every((key) => {
      const item = value[key];
      return typeof item === 'number' && Number.isFinite(item) && item >= 0;
    }) &&
    (value.width as number) > 0 &&
    (value.height as number) > 0
  );
}

/** 质量档位。 */
export type ScreenQuality = 'low' | 'medium' | 'high';

export interface ScreenQualityPreset {
  /** 每秒最多处理多少帧。变化分的积分阈值按它折算，所以档位之间的时间尺度一致。 */
  fps: number;
  /** 拼图里单格的宽度（像素）。 */
  cellWidth: number;
  /** 一张拼图最多几帧。 */
  maxFrames: number;
}

export const SCREEN_QUALITY: Record<ScreenQuality, ScreenQualityPreset> = {
  low: { fps: 4, cellWidth: 480, maxFrames: 6 },
  medium: { fps: 8, cellWidth: 640, maxFrames: 9 },
  high: { fps: 15, cellWidth: 800, maxFrames: 12 },
};

export function isScreenQuality(value: unknown): value is ScreenQuality {
  return typeof value === 'string' && Object.hasOwn(SCREEN_QUALITY, value);
}

/**
 * 节奏档位：控制「多久算换了一次画面」「多久叫醒模型一次」。
 *
 * 这跟画质是两回事 —— 画质决定看得清不清楚，节奏决定什么才值得看一眼。
 * 阈值来自 dsh-see-now 的实测矩阵：12 是「换画面抓得住、日常操作不碎」的平衡点，
 * 7 能连极相似的切换也抓住，代价是小突变也会留帧。
 */
export type ScreenPace = 'calm' | 'normal' | 'dense';

export interface ScreenPacePreset {
  /** 变化分地板：低于它不算「画面变了」。 */
  cutAbs: number;
  /** 两次唤醒之间至少隔多久（秒）。 */
  wakeGapSec: number;
}

export const SCREEN_PACE: Record<ScreenPace, ScreenPacePreset> = {
  calm: { cutAbs: 20, wakeGapSec: 30 },
  normal: { cutAbs: 12, wakeGapSec: 15 },
  dense: { cutAbs: 7, wakeGapSec: 8 },
};

export function isScreenPace(value: unknown): value is ScreenPace {
  return typeof value === 'string' && Object.hasOwn(SCREEN_PACE, value);
}
/** 看屏的采集设置。 */
export interface ScreenWatchOptions {
  source: ScreenSourceKind;
  /** 屏幕：显示器序号（0 起）；摄像头：设备序号（0 起）。 */
  device?: number;
  /** 本地视频文件的绝对路径（source === 'video'）。 */
  path?: string;
  region?: ScreenRegion;
  /**
   * 显示器在屏幕坐标里的位置与大小。
   *
   * 区域是屏幕坐标，视频流是显示器自己的分辨率 —— 缩放不是 100% 时两者对不上，
   * 有边界才能把区域换算进画面里。
   */
  bounds?: ScreenRect;
  quality: ScreenQuality;
  /** 节奏档位。 */
  pace: ScreenPace;
}

/** 拼图里一帧的元信息。 */
export interface SheetFrameInfo {
  /** 相对看屏开始的秒数。 */
  time: number;
  /** 与前一帧的变化分（第一帧是 null）。 */
  score: number | null;
  /** 为什么留下这一帧。 */
  reason: 'start' | 'cut' | 'mark' | 'floor';
}

/** 一张拼图。 */
export interface ScreenSheet {
  /** PNG 的 data URL。 */
  png: string;
  width: number;
  height: number;
  frames: SheetFrameInfo[];
  /** 这张拼图里有没有真的变化（cut/mark）。全屏静止时只有 floor，不该唤醒模型。 */
  changed: boolean;
  /** 这一轮一共看了多少帧。0 说明采集管线根本没在跑。 */
  scanned: number;
  /** 期间最高的变化分。用来分清「画面真没变」与「灵敏度不够」。 */
  maxScore: number;
}

/** 主进程发给采集页的命令。 */
export type CaptureCommand =
  | {
      type: 'start';
      options: ScreenWatchOptions;
      /** 本地视频文件的字节（source === 'video' 时才有）。 */
      video?: ArrayBuffer;
    }
  | { type: 'stop' }
  | { type: 'flush' }
  | { type: 'devices' };

/** 采集页发给主进程的事件。 */
export type CaptureEvent =
  | { type: 'ready' }
  | { type: 'started'; width: number; height: number; black: boolean }
  | { type: 'error'; message: string }
  | { type: 'sheet'; sheet: ScreenSheet }
  | { type: 'devices'; cameras: { id: string; label: string }[] }
  | { type: 'stopped' };
