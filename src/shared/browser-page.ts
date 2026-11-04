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
  const nodes = Array.from(document.querySelectorAll(selector)).filter(visible).slice(0, 120);
  const elements = nodes.map((el, index) => {
    el.setAttribute('data-ti-agent', String(index));
    return { index, kind: kindOf(el), name: nameOf(el), hint: hintOf(el) };
  });
  const body = document.body;
  const text = (body ? body.innerText || body.textContent || '' : '').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 6000);
  return { url: location.href, title: document.title, text, elements };
})()`;

/** 按编号点元素。编号是数字，拼进脚本没有注入面。 */
export function clickScript(index: number): string {
  return `(() => {
  const el = document.querySelector('[data-ti-agent="${index}"]');
  if (!el) return 'not-found';
  el.scrollIntoView?.({ block: 'center' });
  el.click();
  return 'clicked';
})()`;
}

/** 往元素里填字：设值后补发 input/change 事件，页面的框架才认。 */
export function fillScript(index: number, text: string): string {
  return `(() => {
  const el = document.querySelector('[data-ti-agent="${index}"]');
  if (!el) return 'not-found';
  const value = ${literal(text)};
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value');
  if (setter && setter.set) setter.set.call(el, value);
  else el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.focus();
  return 'filled';
})()`;
}

/** JSON 字符串嵌进页面脚本要用的字面量（U+2028/2029 在 JS 字符串里非法）。 */
export function literal(value: string): string {
  return JSON.stringify(value)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
