// @vitest-environment jsdom
// 内置浏览器跑在页面里的脚本：元素清单、点击、填字。
import { describe, expect, it } from 'vitest';
import {
  EXTRACT_SCRIPT,
  activeTargetScript,
  clickScript,
  fillScript,
  focusScript,
  literal,
  settleScript,
  uploadTargetScript,
  waitScript,
} from '../shared/browser-page';

/** 在当前文档里跑一段页面脚本（脚本本身就是 IIFE）。 */
function run<T>(script: string): T {
  return new Function(`return ${script}`)() as T;
}

function setup(html: string): void {
  document.body.innerHTML = html;
  // 编号注册表是页面级的：每个用例从空开始，免得读到上一个用例的元素。
  Reflect.deleteProperty(window, '__tiAgentEls');
}

/** 造一个带 shadow root 的宿主，返回它的 shadow root。 */
function shadowHost(mode: 'open' | 'closed', html: string): ShadowRoot {
  const host = document.createElement('div');
  document.body.append(host);
  const root = host.attachShadow({ mode });
  root.innerHTML = html;
  return root;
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

describe('填字与按键的边界', () => {
  const indexOf = (name: string): number =>
    run<{ elements: { index: number; name: string }[] }>(EXTRACT_SCRIPT).elements.find(
      (element) => element.name === name,
    )!.index;

  it('下拉框按值选中，没有这个选项就说没有（而不是谎报填好）', () => {
    setup('<select id="pick"><option value="a">甲</option><option value="b">乙</option></select>');
    const index = run<{ elements: { index: number }[] }>(EXTRACT_SCRIPT).elements[0]!.index;
    expect(run<string>(fillScript(index, 'b'))).toBe('filled');
    expect((document.querySelector('#pick') as HTMLSelectElement).value).toBe('b');
    expect(run<string>(fillScript(index, 'c'))).toBe('no-option');
  });

  it('可编辑区域写正文，不写 value 属性', () => {
    setup('<div contenteditable="true" id="note">旧内容</div>');
    const index = run<{ elements: { index: number }[] }>(EXTRACT_SCRIPT).elements[0]!.index;
    expect(run<string>(fillScript(index, '新内容'))).toBe('filled');
    expect(document.querySelector('#note')!.textContent).toBe('新内容');
  });

  it('不是输入控件就说不能填字', () => {
    setup('<button>按钮</button>');
    expect(run<string>(fillScript(indexOf('按钮'), '字'))).toBe('not-editable');
  });

  it('页面改写值时不谎报成功', () => {
    setup('<input type="number" />');
    const index = run<{ elements: { index: number }[] }>(EXTRACT_SCRIPT).elements[0]!.index;
    expect(run<string>(fillScript(index, 'abc'))).toBe('mismatch');
  });

  it('按键前能看清焦点在哪：没有目标与有目标分得清', () => {
    setup('<input id="field" /><button>按钮</button>');
    expect(run<string>(activeTargetScript())).toBe('none');
    expect(run<string>(focusScript(99))).toBe('not-found');
    expect(run<string>(focusScript(indexOf('')))).toBe('focused');
    expect(run<{ tag: string }>(activeTargetScript()).tag).toBe('input');
  });
});

describe('条件等待（不再靠固定秒数）', () => {
  it('等文字出现：已经在了就立刻满足', async () => {
    setup('<p>加载完成</p>');
    expect(await run<Promise<string>>(waitScript({ kind: 'text', value: '加载完成' }, 500))).toBe(
      'met',
    );
  });

  it('等文字超时：如实说没出现', async () => {
    setup('<p>别的内容</p>');
    expect(await run<Promise<string>>(waitScript({ kind: 'text', value: '不会出现' }, 250))).toBe(
      'timeout',
    );
  });

  it('等元素：display:none 不算出现，可见了才算', async () => {
    setup('<div id="panel" style="display: none">面板</div>');
    expect(await run<Promise<string>>(waitScript({ kind: 'selector', value: '#panel' }, 250))).toBe(
      'timeout',
    );
    setup('<div id="panel">面板</div>');
    expect(await run<Promise<string>>(waitScript({ kind: 'selector', value: '#panel' }, 250))).toBe(
      'met',
    );
  });

  it('等加载：文档已经 complete 就满足', async () => {
    setup('<p>x</p>');
    expect(await run<Promise<string>>(waitScript({ kind: 'load' }, 250))).toBe('met');
  });

  it('页面没变化时立刻判安静，不等满超时', async () => {
    setup('<p>静止</p><button>好</button>');
    const started = Date.now();
    expect(await run<Promise<string>>(settleScript(3_000))).toBe('settled');
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('页面一直在变就等到超时再报', async () => {
    setup('<p id="text">x</p>');
    let size = 1;
    const timer = setInterval(() => {
      size += 4;
      document.querySelector('#text')!.textContent = 'x'.repeat(size);
    }, 30);
    try {
      expect(await run<Promise<string>>(settleScript(400))).toBe('timeout');
    } finally {
      clearInterval(timer);
    }
  });
});

describe('阴影 DOM（开放的 shadow root）', () => {
  it('列出阴影里的按钮，并且点得到', () => {
    setup('');
    const root = shadowHost('open', '<button>影子里</button>');
    const page = run<{ elements: { index: number; name: string }[] }>(EXTRACT_SCRIPT);
    const button = page.elements.find((element) => element.name === '影子里');
    expect(button).toBeDefined();
    let clicked = false;
    root.querySelector('button')!.addEventListener('click', () => {
      clicked = true;
    });
    expect(run<string>(clickScript(button!.index))).toBe('clicked');
    expect(clicked).toBe(true);
  });

  it('填字与聚焦也进得去，焦点检查认得阴影里的元素', () => {
    setup('');
    const root = shadowHost('open', '<input placeholder="阴影输入" />');
    const page = run<{ elements: { index: number; name: string }[] }>(EXTRACT_SCRIPT);
    const field = page.elements.find((element) => element.name === '阴影输入')!;
    expect(run<string>(fillScript(field.index, '你好'))).toBe('filled');
    expect((root.querySelector('input') as HTMLInputElement).value).toBe('你好');
    expect(run<string>(focusScript(field.index))).toBe('focused');
    expect(run<{ tag: string }>(activeTargetScript()).tag).toBe('input');
  });

  it('等文字与等元素都看得到阴影里的内容', async () => {
    setup('');
    shadowHost('open', '<p>影子文字</p><div id="panel">面板</div>');
    expect(await run<Promise<string>>(waitScript({ kind: 'text', value: '影子文字' }, 300))).toBe(
      'met',
    );
    expect(await run<Promise<string>>(waitScript({ kind: 'selector', value: '#panel' }, 300))).toBe(
      'met',
    );
  });

  it('注册表里的节点被框架换掉时如实说找不到，不去点已脱离的旧节点', () => {
    setup('<button id="b">按钮</button>');
    const page = run<{ elements: { index: number }[] }>(EXTRACT_SCRIPT);
    const old = document.querySelector('#b')!;
    old.remove();
    let clicked = false;
    old.addEventListener('click', () => {
      clicked = true;
    });
    expect(run<string>(clickScript(page.elements[0]!.index))).toBe('not-found');
    expect(clicked).toBe(false);
  });

  it('只改阴影里的内容也算「页面还在动」', async () => {
    setup('');
    const root = shadowHost('open', '<p id="t">x</p>');
    let size = 1;
    const timer = setInterval(() => {
      size += 4;
      root.querySelector('#t')!.textContent = 'x'.repeat(size);
    }, 30);
    try {
      expect(await run<Promise<string>>(settleScript(400))).toBe('timeout');
    } finally {
      clearInterval(timer);
    }
  });

  it('选择器写错要报错，不能等到超时再说没出现', async () => {
    setup('<div></div>');
    await expect(
      run<Promise<string>>(waitScript({ kind: 'selector', value: '##bad' }, 300)),
    ).rejects.toThrow();
  });

  it('闭合的 shadow root 拿不到：如实说找不到（已知上限）', () => {
    setup('');
    shadowHost('closed', '<button>闭合里</button>');
    const page = run<{ elements: { name: string }[] }>(EXTRACT_SCRIPT);
    expect(page.elements.map((element) => element.name)).not.toContain('闭合里');
    expect(run<string>(clickScript(0))).toBe('not-found');
  });
});

describe('字面量转义', () => {
  it('U+2028/2029 被转义（它们在 JS 字符串里非法）', () => {
    expect(literal('a b')).toContain('\\u2028');
    expect(literal('a b')).toContain('\\u2029');
  });
});

describe('上传目标', () => {
  it('按编号拿到文件框本身，开放的 shadow root 里的也能拿到', () => {
    setup('<input type="file" id="f" /><input type="text" id="t" />');
    shadowHost('open', '<input type="file" id="inner" />');
    const page = run<{ elements: { index: number; kind: string }[] }>(EXTRACT_SCRIPT);
    const files = page.elements.filter((element) => element.kind === 'file');
    expect(files).toHaveLength(2);
    expect(run<HTMLInputElement>(uploadTargetScript(files[0]!.index)).id).toBe('f');
    expect(run<HTMLInputElement>(uploadTargetScript(files[1]!.index)).id).toBe('inner');
  });

  it('文件框被判成不可见时也留在清单里（自定义上传按钮背后就是它）', () => {
    setup('<input type="file" aria-hidden="true" /><button>提交</button>');
    const page = run<{ elements: { kind: string }[] }>(EXTRACT_SCRIPT);
    expect(page.elements.map((element) => element.kind)).toContain('file');
  });

  it('不是文件框、编号不存在时只说状态，不返回元素', () => {
    setup('<input type="text" id="t" />');
    const page = run<{ elements: { index: number }[] }>(EXTRACT_SCRIPT);
    expect(run<string>(uploadTargetScript(page.elements[0]!.index))).toBe('not-file-input');
    expect(run<string>(uploadTargetScript(99))).toBe('not-found');
  });
});
