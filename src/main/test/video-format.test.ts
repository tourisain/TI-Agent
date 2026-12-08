// 视频容器归到 video：能直接播的才认，其余留给外部播放器。
import { describe, expect, it } from 'vitest';
import { formatByName, videoMimeOf } from '../../shared/files';

describe('视频格式', () => {
  it('mp4 与 webm 归为 video', () => {
    expect(formatByName('a.mp4')).toBe('video');
    expect(formatByName('剪辑.MP4')).toBe('video');
    expect(formatByName('b.webm')).toBe('video');
  });

  it('给出可直接播的 MIME', () => {
    expect(videoMimeOf('a.mp4')).toBe('video/mp4');
    expect(videoMimeOf('b.webm')).toBe('video/webm');
    expect(videoMimeOf('c.mkv')).toBeUndefined();
  });

  it('认不出的容器不冒充视频', () => {
    expect(formatByName('c.mkv')).toBeNull();
    expect(formatByName('d.avi')).toBeNull();
  });
});
