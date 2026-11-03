/**
 * 看屏结果窗：把模型看到的那张图与它说的话摆在一个小窗里。
 *
 * 为什么单独开一个窗：看屏是后台场景 —— 用户在干别的事，主窗口可能收在托盘里。
 * 这个窗永远置顶，看一眼就走。
 *
 * 不用 React：就一张图、一段话、一个关闭钮，DOM 直接写更省。
 */
import { translate, type Locale } from '../shared/i18n';
import type { ScreenWatchResult } from '../shared/screen-watch';
import './styles/globals.css';

interface PeekBridge {
  close: () => void;
  locale: () => Promise<Locale>;
  onResult: (listener: (result: ScreenWatchResult) => void) => () => void;
}

declare global {
  interface Window {
    tiPeek: PeekBridge;
  }
}

const bridge = window.tiPeek;

const shot = document.getElementById('shot') as HTMLImageElement;
const text = document.getElementById('text') as HTMLParagraphElement;
const time = document.getElementById('time') as HTMLSpanElement;

document.getElementById('close')?.addEventListener('click', () => bridge.close());

// 主题跟着系统的浅色/深色走（主进程把原生主题设成了应用选的那个）。
const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
document.documentElement.classList.toggle('dark', dark);
document.documentElement.classList.toggle('light', !dark);

// 语言由主进程给：这个窗口不共享主窗口的 localStorage。
let locale: Locale = 'zh-CN';
const t = (key: string, fallback: string) => translate(locale, key, fallback);

void bridge.locale().then((value) => {
  locale = value;
  document.getElementById('close')?.setAttribute('aria-label', t('screenPeek.close', '关闭'));
});

bridge.onResult((result) => {
  shot.src = result.image;
  text.textContent = result.text;
  time.textContent = result.time;
});
