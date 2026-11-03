// 看屏的工具参数解析：信任边界上的校验。
import { describe, expect, it } from 'vitest';
import { describeWatchTarget, resolveWatchOptions } from './screen-watch-options';

describe('参数解析', () => {
  it('只给 action 时默认整屏 + 中等质量', () => {
    expect(resolveWatchOptions({ action: 'watch' })).toEqual({
      source: 'screen',
      quality: 'medium',
      pace: 'normal',
    });
  });

  it('来源不认得就说清楚', () => {
    const result = resolveWatchOptions({ action: 'watch', source: 'printer' });
    expect('error' in result).toBe(true);
  });

  it('质量档位不认得就说清楚', () => {
    const result = resolveWatchOptions({ action: 'watch', quality: 'ultra' });
    expect('error' in result).toBe(true);
  });

  it('节奏档位不认得就说清楚', () => {
    expect('error' in resolveWatchOptions({ action: 'watch', pace: 'turbo' })).toBe(true);
    expect(resolveWatchOptions({ action: 'watch', pace: 'dense' })).toEqual({
      source: 'screen',
      quality: 'medium',
      pace: 'dense',
    });
  });

  it('显示器序号得是非负整数', () => {
    expect('error' in resolveWatchOptions({ action: 'watch', display: -1 })).toBe(true);
    expect('error' in resolveWatchOptions({ action: 'watch', display: 1.5 })).toBe(true);
    expect(resolveWatchOptions({ action: 'watch', display: 1 })).toEqual({
      source: 'screen',
      quality: 'medium',
      pace: 'normal',
      device: 1,
    });
  });

  it('摄像头用的是 camera 参数，不是 display', () => {
    expect(resolveWatchOptions({ action: 'watch', source: 'camera', camera: 2 })).toEqual({
      source: 'camera',
      quality: 'medium',
      pace: 'normal',
      device: 2,
    });
    // display 对摄像头不生效。
    expect(resolveWatchOptions({ action: 'watch', source: 'camera', display: 2 })).toEqual({
      source: 'camera',
      quality: 'medium',
      pace: 'normal',
    });
  });

  it('本地视频必须给绝对路径', () => {
    expect('error' in resolveWatchOptions({ action: 'watch', source: 'video' })).toBe(true);
    expect(
      'error' in resolveWatchOptions({ action: 'watch', source: 'video', path: 'clip.mp4' }),
    ).toBe(true);
    expect(
      resolveWatchOptions({
        action: 'watch',
        source: 'video',
        path: process.platform === 'win32' ? 'C:\\clip.mp4' : '/tmp/clip.mp4',
      }),
    ).toEqual({
      source: 'video',
      quality: 'medium',
      pace: 'normal',
      path: process.platform === 'win32' ? 'C:\\clip.mp4' : '/tmp/clip.mp4',
    });
  });

  it('区域参数不合法就说清楚', () => {
    expect('error' in resolveWatchOptions({ action: 'watch', region: { x: 0, y: 0 } })).toBe(true);
    expect(
      'error' in
        resolveWatchOptions({ action: 'watch', region: { x: 0, y: 0, width: 0, height: 5 } }),
    ).toBe(true);
    expect(
      resolveWatchOptions({
        action: 'watch',
        region: { x: 10, y: 20, width: 300, height: 400 },
      }),
    ).toEqual({
      source: 'screen',
      quality: 'medium',
      pace: 'normal',
      region: { x: 10, y: 20, width: 300, height: 400 },
    });
  });
});

describe('人话描述', () => {
  it('整屏、局部、摄像头、视频各说各的', () => {
    expect(describeWatchTarget({ source: 'screen', quality: 'medium', pace: 'normal' })).toContain(
      '整屏',
    );
    expect(
      describeWatchTarget({
        source: 'screen',
        quality: 'medium',
        pace: 'normal',
        region: { x: 1, y: 2, width: 300, height: 400 },
      }),
    ).toContain('局部区域');
    expect(
      describeWatchTarget({ source: 'camera', quality: 'medium', pace: 'normal', device: 1 }),
    ).toContain('第 2 个摄像头');
    expect(
      describeWatchTarget({
        source: 'video',
        quality: 'medium',
        pace: 'normal',
        path: '/tmp/a.mp4',
      }),
    ).toContain('/tmp/a.mp4');
  });
});
