import DOMPurify from 'dompurify';
import { t } from '../app/i18n';

/**
 * 沙箱 iframe 的阅读样式：iframe 是独立文档，rem 不继承外层根字号，正文尺寸全部由 rem 派生，
 * 根字号由 rootSize 注入（见 lib/root-font-size）。
 * htmlScrollY 决定内层文档能否纵向滚动：详情侧 iframe 随内容增高、外层滚动，保持 'hidden'；
 * 预览侧 iframe 固定为可视高度，传 'auto' 让内层自己滚。
 */
const readerDefaults = (rootSize: number, htmlScrollY: 'hidden' | 'auto' = 'hidden') =>
  `:root{color-scheme:light;font-size:${rootSize}px}body{margin:0;padding:1rem;padding-bottom:max(0.75rem,12px)!important;font-family:Arial,"Microsoft YaHei",sans-serif;font-size:0.875rem;line-height:1.6;color:#202124;background:#fff;overflow-wrap:break-word}img{max-width:100%;height:auto}a{text-decoration:underline!important;text-underline-offset:0.125rem}blockquote{margin:1rem 0;padding:.75rem 1rem;border-inline-start:0.1875rem solid #cbd5e1;border-radius:0 .5rem .5rem 0;background:#f8fafc;color:#475569}blockquote>:first-child{margin-top:0}blockquote>:last-child{margin-bottom:0}blockquote blockquote{margin:.75rem 0 0;border-color:#e2e8f0;background:#fff}code{padding:.125rem .375rem;border-radius:.25rem;background:#f1f5f9;color:#334155;font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:.9em}pre{margin:1rem 0;padding:.875rem 1rem;overflow:auto;border:1px solid #1e293b;border-radius:.5rem;background:#0f172a;color:#e2e8f0;font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:.875em;line-height:1.6;white-space:pre}pre code{padding:0;border:0;border-radius:0;background:transparent;color:inherit;font:inherit}hr{height:1px;margin:1.5rem 0;border:0;background:#e2e8f0}footer{margin-top:2rem;padding-top:1rem;border-top:1px solid #e2e8f0;color:#64748b;font-size:.8125em;line-height:1.55}figcaption{margin-top:.5rem;color:#64748b;font-size:.8125em;text-align:center}table{border-collapse:collapse}html{overflow-x:auto;overflow-y:${htmlScrollY}}::-webkit-scrollbar{width:10px;height:10px}::-webkit-scrollbar-track{background:transparent}::-webkit-scrollbar-thumb{border:3px solid transparent;border-radius:999px;background:rgba(0,0,0,.22);background-clip:padding-box}::-webkit-scrollbar-thumb:hover{background-color:rgba(0,0,0,.38)}`;

/**
 * 清洗 HTML 正文，供沙箱 iframe 的 srcDoc 使用。
 * baseUrl 为空时相对地址一律剥除、绝对 http(s) 链接原样保留。
 * rootSize 为当前根字号：iframe 是独立文档，rem 不继承外层，不注入就不随字号设置缩放。
 */
export function sanitizeHtml(
  text: string | null | undefined,
  baseUrl: string,
  rootSize: number,
  htmlScrollY: 'hidden' | 'auto' = 'hidden',
): string {
  const clean = DOMPurify.sanitize(text || t('auto.320c5966', '<p>此内容没有正文。</p>'), {
    WHOLE_DOCUMENT: true,
    FORBID_TAGS: ['form'],
  });
  const doc = new DOMParser().parseFromString(clean, 'text/html');
  doc.querySelectorAll('a[href],img[src]').forEach((el) => {
    const attr = el.localName === 'a' ? 'href' : 'src';
    try {
      const url = new URL(el.getAttribute(attr)!, baseUrl);
      if (['https:', 'http:'].includes(url.protocol)) el.setAttribute(attr, url.href);
      else el.removeAttribute(attr);
    } catch {
      el.removeAttribute(attr);
    }
  });
  const csp = doc.createElement('meta');
  csp.httpEquiv = 'Content-Security-Policy';
  csp.content =
    "default-src 'none'; style-src 'unsafe-inline'; img-src data: https: http:; script-src 'none'; form-action 'none'";
  doc.head.prepend(csp);
  // 只加兜底阅读样式；来源自带的样式在 head 里更靠后，优先级更高。
  const defaults = doc.createElement('style');
  defaults.textContent = readerDefaults(rootSize, htmlScrollY);
  doc.head.prepend(defaults);
  const fit = doc.createElement('style');
  fit.textContent =
    'body{min-width:0!important}table{max-width:100%!important}img{max-width:100%!important;height:auto!important}';
  doc.head.append(fit);
  return '<!doctype html>' + doc.documentElement.outerHTML;
}
