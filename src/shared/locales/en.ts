/**
 * 英文语言包：key → 英文。
 *
 * key 与调用点一一对应（`t('key', '中文')`）。没收录的落回中文，界面不会缺字。
 * 占位符必须与中文侧一致 —— scripts/check-i18n.ts 会逐条比对。
 */
export const en: Record<string, string> = {
  // 原生菜单（主进程）。
  'menu.settings': 'Settings…',
  'menu.newChat': 'New Chat',
  'menu.newProject': 'New Project',
  'menu.close': 'Close Window',
  'menu.edit': 'Edit',
  'menu.view': 'View',
  'menu.window': 'Window',

  // 侧栏入口。
  'nav.sources': 'Files',
  'nav.tasks': 'Tasks',
  'nav.media': 'Views',
  'nav.home': 'Home',

  // 设置分区目录。
  'settings.title': 'Settings',
  'settings.group.basic': 'Basic',
  'settings.group.data': 'Data',
  'settings.group.model': 'Model',
  'settings.group.about': 'About',
  'settings.section.general': 'General',
  'settings.section.appearance': 'Appearance',
  'settings.section.shortcuts': 'Shortcuts',
  'settings.section.workspace': 'Workspace',
  'settings.section.archived': 'Archived',
  'settings.section.connections': 'Connections',
  'settings.section.remotes': 'Remotes',
  'settings.section.providers': 'Model Providers',
  'settings.section.capabilities': 'Built-in Capabilities',
  'settings.section.commands': 'Custom Instructions',
  'settings.section.skills': 'Skills',
  'settings.section.mcp': 'MCP Servers',
  'settings.section.packages': 'Pi Packages',
  'settings.section.about': 'About',
  'settings.section.privacy': 'Privacy',
  'settings.section.terms': 'Terms',

  // 外观。
  'appearance.title': 'Appearance',
  'appearance.theme': 'Theme',
  'appearance.theme.light': 'Light',
  'appearance.theme.dark': 'Dark',
  'appearance.theme.system': 'Follow system',
  'appearance.zoom': 'Page zoom',
  'appearance.fontSize': 'Font size',
  'appearance.icon': 'App icon',
  'appearance.icon.white': 'White',
  'appearance.icon.black': 'Black',
  'appearance.icon.restart': 'Takes effect after restart.',
  'appearance.language': 'Interface language',
  'appearance.uiFont': 'Interface font',
  'appearance.codeFont': 'Code font',
  'appearance.uiFont.hint':
    'Fonts that are not installed are downloaded and enabled automatically (about 20 MB for CJK, 1 MB for Latin).',
  'appearance.codeFont.hint':
    'Used for code blocks, the terminal and diff views. Missing fonts are downloaded automatically.',
  'appearance.font.downloading': 'Downloading the font…',
};
