/**
 * 区域截图覆盖层的入口：把组件挂上去。
 *
 * 单独一页是有意的：这个窗口只需要一张整屏图与一支画笔，
 * 不该把主窗口那一整套界面带进来。
 *
 * 用 createElement 而不是 JSX：这个入口是 .ts（不是 .tsx），JSX 在 .ts 里不合法。
 */
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { RegionOverlay } from './RegionOverlay';
import '../../styles/globals.css';

const root = document.getElementById('root');
if (root) createRoot(root).render(createElement(RegionOverlay));
