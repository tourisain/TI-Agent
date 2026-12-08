/**
 * 内置浏览器跑在目标页面里的脚本。
 *
 * 单独成文件（不 import electron）：这些脚本要原样跑在目标页面里，
 * 还要能被 jsdom 单测直接执行 —— 逻辑写错了要能当场发现，而不是等真去点网页。
 */

export interface BrowserElement {
  index: number;
  /** 元素类型：button / link / textbox … */
  kind: string;
  /** 给模型看的名字：aria-label、可见文字或占位符。 */
  name: string;
  /** 补充线索：链接地址、输入框类型、提示文字。 */
  hint?: string;
}

export interface BrowserPage {
  url: string;
  title: string;
  /** 页面的可见文字（截断）。 */
  text: string;
  /** 可交互元素清单。 */
  elements: BrowserElement[];
}

/**
 * 列出可交互元素并给它们编号。
 *
 * 编号靠往元素上写 `data-ti-agent` 实现：页面结构变了也不会点错人
 * （按序号重新数一遍，点到的可能是另一个东西）。
 */
export const EXTRACT_SCRIPT = `(() => {
  const selector = 'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [onclick], summary, [contenteditable="true"]';
  const visible = (el) => {
    if (el.getAttribute('aria-hidden') === 'true') return false;
    if (el.disabled) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      // jsdom 没有布局，矩形全是 0 —— 那时按「有内容」算可见，别把元素全滤掉。
      const hasText = (el.textContent || '').trim().length > 0;
      return hasText || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
    }
    return rect.width > 1 && rect.height > 1;
  };
  const nameOf = (el) => {
    const label = (el.getAttribute('aria-label') || el.getAttribute('title') || '').trim();
    if (label) return label.slice(0, 60);
    const text = (el.textContent || '').replace(/\\s+/g, ' ').trim();
    if (text) return text.slice(0, 60);
    const placeholder = (el.getAttribute('placeholder') || el.getAttribute('value') || '').trim();
    return placeholder.slice(0, 60);
  };
  const kindOf = (el) => {
    const role = el.getAttribute('role');
    if (role) return role;
    const tag = el.tagName.toLowerCase();
    if (tag === 'a') return 'link';
    if (tag === 'input') {
      const type = el.getAttribute('type') || 'text';
      return type === 'text' ? 'textbox' : type;
    }
    if (tag === 'textarea') return 'textbox';
    if (tag === 'select') return 'combobox';
    return tag;
  };
  const hintOf = (el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'a') return el.getAttribute('href') || undefined;
    if (tag === 'input') {
      const type = el.getAttribute('type');
      const placeholder = el.getAttribute('placeholder');
      return [type && type !== 'text' ? type : undefined, placeholder].filter(Boolean).join(' · ') || undefined;
    }
    return el.getAttribute('name') || undefined;
  };
  // 开放的 shadow root 也要进去找：组件库（Lit/Stencil/Web Components）把按钮藏在里面，
  // document.querySelectorAll 是看不进去的。闭合态 shadow root 拿不到（已知上限）。
  const collect = (root, out) => {
    out.push(...root.querySelectorAll(selector));
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) collect(el.shadowRoot, out);
  };
  const all = [];
  collect(document, all);
  // 隐藏的 <input type="file"> 也留下：自定义上传按钮背后就是它，看不见但上传要按编号用它。
  const nodes = all
    .filter((el) => visible(el) || (el.tagName === 'INPUT' && el.type === 'file'))
    .slice(0, 120);
  // 编号 → 元素的注册表：阴影里的元素 document.querySelector 找不到，点/填/聚焦都按它取。
  window.__tiAgentEls = nodes;
  const elements = nodes.map((el, index) => {
    el.setAttribute('data-ti-agent', String(index));
    return { index, kind: kindOf(el), name: nameOf(el), hint: hintOf(el) };
  });
  const body = document.body;
  let text = body ? body.innerText || body.textContent || '' : '';
  // 阴影里的正文不进 body.innerText：一并拼上，模型才读得到组件里的内容。
  for (const el of document.querySelectorAll('*'))
    if (el.shadowRoot) text += ' ' + (el.shadowRoot.textContent || '');
  text = text.replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 6000);
  return { url: location.href, title: document.title, text, elements };
})()`;

/** 按编号点元素。编号是数字，拼进脚本没有注入面。 */
export function clickScript(index: number): string {
  return `(() => {
  // 先按注册表取：阴影里的元素 document.querySelector 看不到。
  // 注册表是上一轮 read 的快照：节点被框架换掉（isConnected 为假）就回落到 querySelector。
  const cached = (window.__tiAgentEls || [])[${index}];
  const el = cached && cached.isConnected ? cached : document.querySelector('[data-ti-agent="${index}"]');
  if (!el) return 'not-found';
  el.scrollIntoView?.({ block: 'center' });
  el.click();
  return 'clicked';
})()`;
}

/** 填字结果：页面可能拒收或改写（数字框滤字、maxlength 截断、只读、下拉里没有这个选项），
 *  只有读回来与写入一致才算 filled —— 否则 Agent 会以为填好了，接着把回车发进一个空输入框。
 *  shortcut: 只比对值本身；金额框这类「格式化后显示」的控件会被判成 mismatch，需按回读值再填一次。 */
export type FillStatus = 'filled' | 'not-found' | 'not-editable' | 'no-option' | 'mismatch';

/** 往元素里填字：按控件类型设值后补发 input/change 事件，页面的框架才认。 */
export function fillScript(index: number, text: string): string {
  return `(() => {
  // 先按注册表取：阴影里的元素 document.querySelector 看不到。
  // 注册表是上一轮 read 的快照：节点被框架换掉（isConnected 为假）就回落到 querySelector。
  const cached = (window.__tiAgentEls || [])[${index}];
  const el = cached && cached.isConnected ? cached : document.querySelector('[data-ti-agent="${index}"]');
  if (!el) return 'not-found';
  const value = ${literal(text)};
  const tag = el.tagName.toLowerCase();
  const editable = el.isContentEditable || el.getAttribute('contenteditable') === 'true';
  if (tag !== 'input' && tag !== 'textarea' && tag !== 'select' && !editable)
    return 'not-editable';
  if (tag === 'select') el.value = value;
  else if (editable) el.textContent = value;
  else {
    const proto = tag === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value');
    if (setter && setter.set) setter.set.call(el, value);
    else el.value = value;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.focus();
  const read = editable ? el.textContent || '' : el.value;
  if (String(read) === value) return 'filled';
  return tag === 'select' ? 'no-option' : 'mismatch';
})()`;
}

/** 按编号把焦点放到元素上：press 之前先确定按键要发给谁。 */
export function focusScript(index: number): string {
  return `(() => {
  // 先按注册表取：阴影里的元素 document.querySelector 看不到。
  // 注册表是上一轮 read 的快照：节点被框架换掉（isConnected 为假）就回落到 querySelector。
  const cached = (window.__tiAgentEls || [])[${index}];
  const el = cached && cached.isConnected ? cached : document.querySelector('[data-ti-agent="${index}"]');
  if (!el) return 'not-found';
  el.focus();
  // 阴影里的元素是 shadowRoot 的 activeElement，不是 document 的。
  const root = el.getRootNode();
  const active = (root && root.activeElement) || document.activeElement;
  return active === el ? 'focused' : 'not-focusable';
})()`;
}

/** 上传要找的是文件框本身：把它的句柄交给 CDP 挂文件。
 *  返回元素，或 not-found / not-file-input 两种状态字符串。 */
export function uploadTargetScript(index: number): string {
  return `(() => {
  // 先按注册表取：阴影里的元素 document.querySelector 看不到。
  // 注册表是上一轮 read 的快照：节点被框架换掉（isConnected 为假）就回落到 querySelector。
  const cached = (window.__tiAgentEls || [])[${index}];
  const el = cached && cached.isConnected ? cached : document.querySelector('[data-ti-agent="${index}"]');
  if (!el) return 'not-found';
  if (el.tagName !== 'INPUT' || el.type !== 'file') return 'not-file-input';
  return el;
})()`;
}

/** 当前焦点在哪个元素上：'none' 表示没有（按键会发给页面主体，回车等于乱发）。 */
export function activeTargetScript(): string {
  return `(() => {
  let el = document.activeElement;
  // 焦点可能落在开放的 shadow root 里：一路下钻到最内层。
  while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
  if (!el || el === document.body || el === document.documentElement) return 'none';
  const name = (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.textContent || '')
    .replace(/\\s+/g, ' ')
    .trim()
    .slice(0, 40);
  return { tag: el.tagName.toLowerCase(), name };
})()`;
}

/** JSON 字符串嵌进页面脚本要用的字面量（U+2028/2029 在 JS 字符串里非法）。 */
export function literal(value: string): string {
  return JSON.stringify(value)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** 等一个条件成立：文字出现、元素可见、页面加载完。条件都是「用户能看见什么」，
 *  不用固定的秒数去赌 —— 慢站上 800ms 不够，快点完的页面白等。
 *  shortcut: 只在页面里轮询（120ms 一次）；闭合态 shadow root 里的文字与元素查不到。 */
export type WaitCondition = { kind: 'text' | 'selector' | 'load'; value?: string };

export function waitScript(condition: WaitCondition, timeoutMs: number): string {
  return `(async () => {
  const deadline = Date.now() + ${timeoutMs};
  const value = ${literal(condition.value ?? '')};
  const visible = (el) => {
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  };
  // 开放 shadow root 里也要找：组件库把内容藏在里面，document.querySelector 看不进去。
  const deepFind = (root, sel) => {
    // 选择器写错要当场抛出去（调用方会报「选择器要写合法 CSS」），不能吞成「没等到」。
    const hit = root.querySelector(sel);
    if (hit) return hit;
    for (const el of root.querySelectorAll('*'))
      if (el.shadowRoot) {
        const found = deepFind(el.shadowRoot, sel);
        if (found) return found;
      }
    return null;
  };
  // 阴影里的正文不进 body.innerText：文字等待要把各层 shadow root 的文本也拼上。
  const deepText = () => {
    let text = (document.body && (document.body.innerText || document.body.textContent)) || '';
    for (const el of document.querySelectorAll('*'))
      if (el.shadowRoot) text += ' ' + (el.shadowRoot.textContent || '');
    return text;
  };
  const met = () => {
    if ('${condition.kind}' === 'text') return deepText().includes(value);
    if ('${condition.kind}' === 'selector') {
      const el = deepFind(document, value);
      return !!el && visible(el);
    }
    return document.readyState === 'complete';
  };
  while (Date.now() < deadline) {
    if (met()) return 'met';
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  return met() ? 'met' : 'timeout';
})()`;
}

/**
 * 点击/按键之后等页面安静下来：结构签名连续两次不变、文档已加载完。
 *
 * 固定等 800ms 是最糟的组合 —— 慢站还没回来就开始读，快站白等。
 * 导航会把脚本上下文销毁（executeJavaScript 当场 reject），那种情况由调用方等 did-finish-load。
 */
export function settleScript(timeoutMs: number): string {
  return `(async () => {
  const deadline = Date.now() + ${timeoutMs};
  const shadowTextLength = () => {
    let length = 0;
    for (const el of document.querySelectorAll('*'))
      if (el.shadowRoot) length += (el.shadowRoot.textContent || '').length;
    return length;
  };
  const signature = () => [
    location.href,
    document.readyState,
    document.querySelectorAll('[data-ti-agent]').length,
    (document.body && (document.body.innerText || document.body.textContent || '').length) || 0,
    shadowTextLength(),
  ].join('|');
  let last = signature();
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 120));
    const next = signature();
    if (next === last && document.readyState === 'complete') return 'settled';
    last = next;
  }
  return 'timeout';
})()`;
}
