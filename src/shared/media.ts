/** 本地媒体视图：工作区里的视频与图片。 */
export interface MediaItem {
  readonly id: string; // 相对工作区的稳定标识
  readonly name: string; // 文件名
  readonly path: string; // 绝对路径
  readonly kind: 'video' | 'image'; // 视频还是图片
  readonly size: number; // 字节
  readonly modifiedAt: string; // ISO 时间
  readonly projectId: string | null; // 所属项目（顶层文件为 null）
}
export interface MediaApi {
  list(): Promise<readonly MediaItem[]>;
  /** 用系统默认应用打开（外部播放器 / 看图程序）。 */
  open(id: string): Promise<void>;
  /** 在应用内预览：返回可直接给 <video src> 或 <img src> 用的本地 URL。 */
  previewUrl(id: string): Promise<string | null>;
  onChanged(listener: () => void): () => void;
}
