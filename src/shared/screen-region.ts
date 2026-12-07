// 区域截图的跨进程契约：主窗口发起，覆盖层收画面、交结果。
export interface ScreenRegionRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 覆盖层拿到的整屏截图与换算系数。 */
export interface ScreenRegionOverlayState {
  /** 整屏截图（data URL）。 */
  image: string;
  imageWidth: number;
  imageHeight: number;
  /** 图片像素 ÷ 屏幕坐标：屏幕上的位置乘它就是图里的位置。 */
  scale: number;
}

/** 覆盖层交回的选区（图片像素）与合成图（base64，无 data: 前缀）。 */
export interface ScreenRegionOverlayPayload {
  png: string;
  region: ScreenRegionRect;
}

export interface ScreenRegionResult {
  ok: boolean;
  /** 可直接插进输入框的内联图片标记。 */
  token?: string;
  name?: string;
  error?: string;
}

/** 主窗口用的入口：点一下开始框选。 */
export interface ScreenRegionApi {
  start(): Promise<ScreenRegionResult>;
}

/** 覆盖层窗口的桥：只暴露「要画面」「交回结果」「取消」三件事。 */
export interface ScreenRegionOverlayBridge {
  ready(): void;
  onState(listener: (state: ScreenRegionOverlayState) => void): () => void;
  submit(payload: ScreenRegionOverlayPayload): Promise<boolean>;
  cancel(): void;
}
