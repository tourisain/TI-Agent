// 文档内链接交给系统浏览器前的协议校验：只放行 http(s)，
// file: / javascript: 等协议必须被拒（否则渲染层可借它读本机文件或执行脚本）。
import { expect, it } from 'vitest';
import { externalLinkHref } from '../../resources';

it('放行 http(s) 链接并规范化', () => {
  expect(externalLinkHref('https://example.com/a')).toBe('https://example.com/a');
  expect(externalLinkHref('http://example.com')).toBe('http://example.com/');
});

it('拒绝非 http(s) 协议', () => {
  expect(() => externalLinkHref('file:///C:/Windows/System32/cmd.exe')).toThrow('不支持的链接协议');
  expect(() => externalLinkHref('javascript:alert(1)')).toThrow('不支持的链接协议');
  expect(() => externalLinkHref('data:text/html,<script>alert(1)</script>')).toThrow(
    '不支持的链接协议',
  );
});

it('拒绝无法解析的链接', () => {
  expect(() => externalLinkHref('not a url')).toThrow();
});
