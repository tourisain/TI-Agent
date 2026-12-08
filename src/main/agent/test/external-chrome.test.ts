// 外部 Chrome 的纯计算部分：端口文件解析、启动参数、候选路径。
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => 'C:/data' } }));

import { chromeArgs, chromeCandidates, chromeProfileDir, parsePortFile } from '../external-chrome';

describe('parsePortFile', () => {
  it('取第一行的端口', () => {
    expect(parsePortFile('9222\n/devtools/browser/abc')).toBe(9222);
    expect(parsePortFile('64170')).toBe(64170);
  });

  it('写了一半或内容不对时当没有', () => {
    expect(parsePortFile('')).toBeNull();
    expect(parsePortFile('abc')).toBeNull();
    expect(parsePortFile('0')).toBeNull();
    expect(parsePortFile('70000')).toBeNull();
  });
});

describe('chromeArgs', () => {
  it('专用配置目录 + 端口交给 Chrome 自己挑', () => {
    const args = chromeArgs('C:/data/chrome-profile');
    expect(args).toContain('--user-data-dir=C:/data/chrome-profile');
    expect(args).toContain('--remote-debugging-port=0');
    expect(args.at(-1)).toBe('about:blank');
  });
});

describe('chromeCandidates', () => {
  afterEach(() => {
    delete process.env.TI_AGENT_CHROME;
  });

  it('环境变量指定的路径排在最前，方便自定义安装位置', () => {
    process.env.TI_AGENT_CHROME = 'D:/Chrome/chrome.exe';
    expect(chromeCandidates()[0]).toBe('D:/Chrome/chrome.exe');
  });

  it('配置目录落在 userData 下，不动用户平时的 Chrome', () => {
    expect(chromeProfileDir()).toContain('chrome-profile');
  });
});
