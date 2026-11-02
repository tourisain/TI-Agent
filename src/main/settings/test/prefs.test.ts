// settings/prefs 的偏好读写：默认值回退、JSON 键损坏容错与部分合并语义。
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let database: DatabaseSync;

vi.mock('../../database', () => ({ getDatabase: () => database }));

import {
  getAgentInstruction,
  getKeybindingOverrides,
  getTaskNotificationPrefs,
  normalizeFontSize,
  readSetting,
  resetKeybindingOverrides,
  savedDesktopNotifications,
  savedFontSize,
  savedOpenAtLogin,
  experimentEnabled,
  savedExperiments,
  savedPendingInstall,
  setAgentInstruction,
  setDesktopNotifications,
  setExperiment,
  setKeybindingOverrides,
  setPendingInstall,
  setTaskNotificationPrefs,
  writeSetting,
} from '../prefs';

function insert(sql: string, ...values: SQLInputValue[]) {
  database.prepare(sql).run(...values);
}

beforeEach(() => {
  database = new DatabaseSync(':memory:');
  database.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
});

it('上下文策略与执行-验证-迭代默认开启，其余默认关闭', () => {
  expect(savedExperiments()).toEqual({
    master: true,
    'usage-cost': false,
    'context-strategy': true,
    checkpoint: false,
    'git-sidebar': false,
    verifier: true,
  });
  // 写坏的值按默认值算（不是一律关闭）。
  insert("INSERT INTO workspace_settings VALUES ('experimental-features', 'broken')");
  expect(savedExperiments().master).toBe(true);
  expect(setExperiment('master', false).master).toBe(false);
  expect(setExperiment('master', true).master).toBe(true);
});

it('每个子项有自己的开关', () => {
  expect(setExperiment('checkpoint', true).checkpoint).toBe(true);
  expect(setExperiment('checkpoint', false).checkpoint).toBe(false);
  expect(setExperiment('git-sidebar', true)['git-sidebar']).toBe(true);
  expect(setExperiment('usage-cost', true)['usage-cost']).toBe(true);
  expect(setExperiment('context-strategy', false)['context-strategy']).toBe(false);
  expect(setExperiment('verifier', false).verifier).toBe(false);
});

it('总开关关着时子项一律不可用，子项自己开着也不算数', () => {
  setExperiment('master', false);
  setExperiment('usage-cost', true);
  expect(experimentEnabled('usage-cost')).toBe(false);
  setExperiment('master', true);
  expect(experimentEnabled('usage-cost')).toBe(true);
  setExperiment('master', false);
  expect(experimentEnabled('usage-cost')).toBe(false);
});

it('treats the master switch as off once it is turned off', () => {
  expect(experimentEnabled('master')).toBe(true);
  setExperiment('master', true);
  expect(experimentEnabled('master')).toBe(true);
  setExperiment('master', false);
  expect(experimentEnabled('master')).toBe(false);
  expect(savedExperiments().master).toBe(false);
});

it('keeps login startup off unless the user opted in', () => {
  expect(savedOpenAtLogin()).toBe(false);
  insert("INSERT INTO workspace_settings VALUES ('open-at-login', '1')");
  expect(savedOpenAtLogin()).toBe(true);
  insert("INSERT OR REPLACE INTO workspace_settings VALUES ('open-at-login', '0')");
  expect(savedOpenAtLogin()).toBe(false);
});

describe('font size', () => {
  it('rounds and clamps any value into 12–20', () => {
    insert("INSERT INTO workspace_settings VALUES ('font-size', '17')");
    expect(savedFontSize()).toBe(17);
    insert("INSERT OR REPLACE INTO workspace_settings VALUES ('font-size', '9')");
    expect(savedFontSize()).toBe(12);
    insert("INSERT OR REPLACE INTO workspace_settings VALUES ('font-size', '64')");
    expect(savedFontSize()).toBe(20);
    insert("INSERT OR REPLACE INTO workspace_settings VALUES ('font-size', 'broken')");
    expect(savedFontSize()).toBe(16);
    expect(normalizeFontSize(13.4)).toBe(13);
    expect(normalizeFontSize(Number.NaN)).toBe(16);
  });

  it('uses the default when no font size is stored', () => {
    expect(savedFontSize()).toBe(16);
  });
});

describe('task notification prefs', () => {
  it('round-trips saved prefs', () => {
    expect(setTaskNotificationPrefs({ completed: true, failed: false })).toEqual({
      completed: true,
      failed: false,
    });
    expect(getTaskNotificationPrefs()).toEqual({ completed: true, failed: false });
  });

  it('falls back to defaults on corrupt stored JSON', () => {
    insert("INSERT INTO workspace_settings VALUES ('task-notifications', 'not-json')");
    expect(getTaskNotificationPrefs()).toEqual({ completed: false, failed: true });
  });

  it('rejects invalid shapes instead of persisting them', () => {
    expect(() => setTaskNotificationPrefs({ completed: 'yes' })).toThrow();
    expect(getTaskNotificationPrefs()).toEqual({ completed: false, failed: true });
  });
});

describe('desktop notifications', () => {
  it('defaults to enabled and round-trips', () => {
    expect(savedDesktopNotifications()).toBe(true);
    expect(setDesktopNotifications(false)).toBe(false);
    expect(savedDesktopNotifications()).toBe(false);
    expect(setDesktopNotifications(true)).toBe(true);
    expect(savedDesktopNotifications()).toBe(true);
  });

  it('把改名前的旧键迁到新键：用户已有的取舍不丢，旧键不留', () => {
    writeSetting('campus-notifications', '0');
    expect(savedDesktopNotifications()).toBe(false);
    expect(readSetting('desktop-notifications')).toBe('0');
    expect(readSetting('campus-notifications')).toBeUndefined();
  });
});

describe('keybinding overrides', () => {
  it('merges patches without touching stored actions', () => {
    expect(setKeybindingOverrides({ 'global-search': 'Mod+Shift+K' })).toEqual({
      'global-search': 'Mod+Shift+K',
    });
    expect(setKeybindingOverrides({ 'open-home': 'Mod+Shift+H' })).toEqual({
      'global-search': 'Mod+Shift+K',
      'open-home': 'Mod+Shift+H',
    });
    expect(getKeybindingOverrides()).toEqual({
      'global-search': 'Mod+Shift+K',
      'open-home': 'Mod+Shift+H',
    });
  });

  it('round-trips an explicit unbind', () => {
    expect(setKeybindingOverrides({ 'close-tab': null })).toEqual({ 'close-tab': null });
    expect(getKeybindingOverrides()).toEqual({ 'close-tab': null });
  });

  it('falls back to empty overrides on corrupt stored JSON', () => {
    insert("INSERT INTO workspace_settings VALUES ('keybindings', 'not-json')");
    expect(getKeybindingOverrides()).toEqual({});
    // 'null' 能通过 JSON.parse 但不是覆盖项对象，读取路径同样不能抛错。
    insert("INSERT OR REPLACE INTO workspace_settings VALUES ('keybindings', 'null')");
    expect(getKeybindingOverrides()).toEqual({});
  });

  it('drops unknown action ids and invalid accelerators inside stored JSON', () => {
    insert(
      `INSERT INTO workspace_settings VALUES ('keybindings', '{"not-an-action":"Mod+K","zoom-in":"Nope","open-mail":"Mod+2","close-tab":null}')`,
    );
    // open-mail 的动作已删（邮箱功能下线），存着的旧覆盖项跟着丢掉，用户其它快捷键不受影响。
    expect(getKeybindingOverrides()).toEqual({ 'close-tab': null });
  });

  it('rejects unknown action ids and invalid accelerators instead of persisting them', () => {
    expect(() => setKeybindingOverrides({ 'not-an-action': 'Mod+K' })).toThrow();
    expect(() => setKeybindingOverrides({ 'zoom-in': 'Nope' })).toThrow();
    expect(getKeybindingOverrides()).toEqual({});
  });

  it('reset clears every override', () => {
    setKeybindingOverrides({ 'zoom-in': 'Mod+Shift+=', 'close-tab': null });
    expect(resetKeybindingOverrides()).toEqual({});
    expect(getKeybindingOverrides()).toEqual({});
  });
});

describe('agent instruction', () => {
  it('round-trips text and trims surrounding whitespace', () => {
    expect(setAgentInstruction('  回答先给结论。  ')).toBe('回答先给结论。');
    expect(getAgentInstruction()).toBe('回答先给结论。');
  });

  it('rejects over-long text instead of persisting it', () => {
    expect(() => setAgentInstruction('x'.repeat(2001))).toThrow();
    expect(getAgentInstruction()).toBe('');
  });

  it('falls back to empty on corrupted or over-long stored values', () => {
    insert("INSERT INTO workspace_settings VALUES ('agent-instruction', ?)", 'y'.repeat(2001));
    expect(getAgentInstruction()).toBe('');
  });

  it('clearing writes an empty value that stays empty', () => {
    setAgentInstruction('先给结论。');
    expect(setAgentInstruction('')).toBe('');
    expect(getAgentInstruction()).toBe('');
  });
});

describe('pending update install', () => {
  it('round-trips the deferred install flag', () => {
    expect(setPendingInstall(true)).toBe(true);
    expect(savedPendingInstall()).toBe(true);
    expect(setPendingInstall(false)).toBe(false);
    expect(savedPendingInstall()).toBe(false);
  });

  it('treats a corrupted value as nothing pending rather than trying to install', () => {
    insert("INSERT INTO workspace_settings VALUES ('pending-install', 'yes')");
    expect(savedPendingInstall()).toBe(false);
  });
});
