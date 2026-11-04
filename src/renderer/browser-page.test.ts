// @vitest-environment jsdom
// 内置浏览器跑在页面里的脚本：元素清单、点击、填字。
import { describe, expect, it } from 'vitest';
import { EXTRACT_SCRIPT, clickScript, fillScript, literal } from '../shared/browser-page';

/** 在当前文档里跑一段页面脚本（脚本本身就是 IIFE）。 */
function run<T>(script: string): T {
  return new Function(`return ${script}`)() as T;
}

function setup(html: string): void {
  document.body.innerHTML = html;
}

describe('页面元素清单', () => {
  it('列出可交互元素并编号', () => {
    setup(`
      <a href="/docs">文档</a>
      <button aria-label="提交">发送</button>
      <input type="text" placeholder="搜索" />
      <button disabled>不可用</button>
      <span>不是控件</span>
    `);
    const page = run<{ elements: { index: number; kind: string; name: string; hint?: string }[] }>(
      EXTRACT_SCRIPT,
    );
    const names = page.elements.map((element) => element.name);
    expect(names).toContain('文档');
    expect(names).toContain('提交');
    expect(names).toContain('搜索');
    // 禁用的按钮不算。
    expect(names).not.toContain('不可用');
    // 编号从 0 起且连续。
    expect(page.elements.map((element) => element.index)).toEqual(
      page.elements.map((_element, index) => index),
    );
    // 类型与线索。
    const link = page.elements.find((element) => element.name === '文档');
    expect(link?.kind).toBe('link');
    expect(link?.hint).toBe('/docs');
    const input = page.elements.find((element) => element.name === '搜索');
    expect(input?.kind).toBe('textbox');
  });

  it('正文也会带回来', () => {
    setup('<p>这是页面上的一段正文。</p><button>好</button>');
    const page = run<{ text: string }>(EXTRACT_SCRIPT);
    expect(page.text).toContain('这是页面上的一段正文');
  });
});

describe('点击与填字', () => {
  it('按编号点到对应的元素', () => {
    setup('<button id="first">甲</button><button id="second">乙</button>');
    const page = run<{ elements: { index: number; name: string }[] }>(EXTRACT_SCRIPT);
    const second = page.elements.find((element) => element.name === '乙');
    expect(second).toBeDefined();
    document.body.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      target.setAttribute('data-clicked', 'yes');
    });
    expect(run<string>(clickScript(second!.index))).toBe('clicked');
    expect(document.querySelector('#second')?.getAttribute('data-clicked')).toBe('yes');
  });

  it('编号不存在就说找不到', () => {
    setup('<button>甲</button>');
    expect(run<string>(clickScript(99))).toBe('not-found');
    expect(run<string>(fillScript(99, '字'))).toBe('not-found');
  });

  it('填字会设值并补发 input 事件', () => {
    setup('<input id="field" />');
    const page = run<{ elements: { index: number; name: string }[] }>(EXTRACT_SCRIPT);
    const field = page.elements.find((element) => element.name === '');
    let fired = false;
    document.addEventListener('input', () => {
      fired = true;
    });
    expect(run<string>(fillScript(field!.index, '你好'))).toBe('filled');
    expect((document.querySelector('#field') as HTMLInputElement).value).toBe('你好');
    expect(fired).toBe(true);
  });

  it('文本里的引号不会破坏脚本', () => {
    setup('<input id="field" />');
    const page = run<{ elements: { index: number }[] }>(EXTRACT_SCRIPT);
    const dangerous = 'he said "hi" & \\ left';
    expect(run<string>(fillScript(page.elements[0]!.index, dangerous))).toBe('filled');
    expect((document.querySelector('#field') as HTMLInputElement).value).toBe(dangerous);
  });
});

describe('字面量转义', () => {
  it('U+2028/2029 被转义（它们在 JS 字符串里非法）', () => {
    expect(literal('a b')).toContain('\\u2028');
    expect(literal('a b')).toContain('\\u2029');
  });
});
