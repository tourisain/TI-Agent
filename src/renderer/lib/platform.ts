// 由隔离的 preload 提供系统标识，窗口控件与键位提示共用。
import { t } from '../app/i18n';
export const platform = window.tiAgent?.platform === 'darwin' ? 'mac' : 'other';
/** 惰性求值：模块级常量在导入时定型，那时语言包还没从主进程加载。 */
export const fileManagerName = () =>
  platform === 'mac' ? 'Finder' : t('auto.17abd349', '资源管理器');
