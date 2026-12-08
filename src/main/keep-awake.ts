/**
 * 防止休眠：跟着设置开关启停 powerSaveBlocker。
 *
 * 用 prevent-app-suspension 而不是 display：长任务不该因为系统挂起而中断，
 * 但屏幕该熄还是熄 —— 让人盯着亮屏等一个定时任务没有意义。
 */
import { powerSaveBlocker } from 'electron';
import { readSetting, writeSetting } from './settings/prefs';

export const KEEP_AWAKE_KEY = 'keep-awake';

export function keepAwakeEnabled(): boolean {
  return readSetting(KEEP_AWAKE_KEY) === '1';
}

// 同一个 blocker 不能重复 start：持有 id 才能准确停掉。
let blockerId: number | null = null;

/** 按当前设置启停；启动时与设置变更后各调一次，重复调用不会叠加。 */
export function applyKeepAwake(): void {
  const wanted = keepAwakeEnabled();
  if (wanted && blockerId === null) {
    blockerId = powerSaveBlocker.start('prevent-app-suspension');
  } else if (!wanted && blockerId !== null) {
    powerSaveBlocker.stop(blockerId);
    blockerId = null;
  }
}

export function setKeepAwake(enabled: boolean): boolean {
  writeSetting(KEEP_AWAKE_KEY, enabled ? '1' : '0');
  applyKeepAwake();
  return enabled;
}
