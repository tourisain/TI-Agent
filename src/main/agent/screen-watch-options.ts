/**
 * 看屏的工具参数解析：把模型给的原始参数收成一份采集设置。
 *
 * 单独成文件是为了能测：这是信任边界上的校验，主进程与采集页都要信它。
 */
import { isAbsolute } from 'node:path';
import {
  isScreenPace,
  isScreenQuality,
  validRegion,
  type ScreenWatchOptions,
} from '../../shared/screen-watch';

/** 工具传进来的原始参数。 */
export interface ScreenWatchParams {
  action?: unknown;
  source?: unknown;
  display?: unknown;
  camera?: unknown;
  path?: unknown;
  region?: unknown;
  quality?: unknown;
  pace?: unknown;
}

/** 把工具参数收成一份采集设置；不对就返回一句人话。 */
export function resolveWatchOptions(
  params: ScreenWatchParams,
): ScreenWatchOptions | { error: string } {
  const source = params.source === undefined ? 'screen' : params.source;
  if (source !== 'screen' && source !== 'camera' && source !== 'video')
    return { error: 'source 只能是 screen / camera / video。' };
  const quality = params.quality === undefined ? 'medium' : params.quality;
  if (!isScreenQuality(quality)) return { error: 'quality 只能是 low / medium / high。' };
  const pace = params.pace === undefined ? 'normal' : params.pace;
  if (!isScreenPace(pace)) return { error: 'pace 只能是 calm / normal / dense / fine。' };
  const options: ScreenWatchOptions = { source, quality, pace };
  const index = source === 'camera' ? params.camera : params.display;
  if (index !== undefined) {
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0)
      return { error: 'display / camera 得是非负整数。' };
    options.device = index;
  }
  if (source === 'video') {
    if (typeof params.path !== 'string' || !params.path.trim())
      return { error: 'source=video 时要给 path（本地视频文件的绝对路径）。' };
    if (!isAbsolute(params.path)) return { error: 'path 得是绝对路径。' };
    options.path = params.path;
  }
  if (params.region !== undefined) {
    if (!validRegion(params.region))
      return { error: 'region 的 x/y/width/height 得是 0 以上的数字（width、height 大于 0）。' };
    options.region = params.region;
  }
  return options;
}

/** 采集设置的人话版：授权框与状态里都用它。 */
export function describeWatchTarget(options: ScreenWatchOptions): string {
  const parts: string[] = [];
  if (options.source === 'camera') parts.push(`第 ${(options.device ?? 0) + 1} 个摄像头`);
  else if (options.source === 'video') parts.push(`本地视频（${options.path ?? ''}）`);
  else parts.push(`第 ${(options.device ?? 0) + 1} 块显示器`);
  if (options.region)
    parts.push(
      `局部区域（${Math.round(options.region.x)}, ${Math.round(options.region.y)} 起 ${Math.round(options.region.width)}×${Math.round(options.region.height)}）`,
    );
  else parts.push('整屏');
  return `实时看屏：${parts.join('，')}`;
}
