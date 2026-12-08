// 全局搜索 setting 入口的单一索引：每项 = 一个已实现的设置选项（含内置关键词，
// 覆盖同义词与英文），按 section 聚合后供 GlobalSearchDialog 匹配展示。
import type { GlobalSearchResult } from '../../../shared/search';
import type { SettingsSectionId } from '../../../shared/settings';
import { translate } from '../../../shared/i18n';
import { useLocaleStore } from '../../app/i18n';

export interface SettingsSearchItem {
  /** 索引项 id（稳定键）。 */
  id: string;
  section: SettingsSectionId;
  title: string;
  /** 关键词：分类别名、同义词与常见英文。 */
  keywords: string[];
}

export const settingsSearchItems: SettingsSearchItem[] = [
  {
    id: 'experimental-features',
    section: 'general',
    title: '试验功能',
    keywords: ['通用', '实验', 'experimental'],
  },
  {
    id: 'experimental-usage-cost',
    section: 'general',
    title: '用量与成本',
    keywords: ['通用', '试验', '价格', '花费', '成本', 'token', '缺页', '检索', 'price', 'cost'],
  },
  {
    id: 'experimental-context-strategy',
    section: 'general',
    title: '上下文策略',
    keywords: ['通用', '试验', '压缩', '上下文', '索引', 'compact'],
  },
  {
    id: 'experimental-checkpoint',
    section: 'general',
    title: '自动检查点',
    keywords: ['通用', '试验', '检查点', '快照', '回滚', 'git', 'checkpoint'],
  },
  {
    id: 'model-pricing',
    section: 'general',
    title: '模型价格',
    keywords: ['通用', '试验', '价格', '单价', '花费', 'price'],
  },
  {
    id: 'nav-entries',
    section: 'general',
    title: '导航入口',
    keywords: ['通用', '侧栏', '导航', '入口', '隐藏', '显示', 'sidebar', 'nav'],
  },
  // 通用（含系统通知子节）
  {
    id: 'open-at-login',
    section: 'general',
    title: '开机自启动',
    keywords: ['通用', '自启动', '开机', '启动', 'login', 'auto'],
  },
  {
    id: 'desktop-notifications',
    section: 'general',
    title: '桌面通知提醒',
    keywords: ['通用', '通知', '提醒', '消息', '弹窗', '桌面通知', 'notify'],
  },
  {
    id: 'notify-run-failed',
    section: 'general',
    title: '任务失败时提醒',
    keywords: ['通用', '通知', '任务', '失败', 'agent', '提醒', '错误'],
  },
  {
    id: 'notify-run-completed',
    section: 'general',
    title: '任务完成时提醒',
    keywords: ['通用', '通知', '任务', '完成', 'agent', '提醒'],
  },
  {
    id: 'snooze',
    section: 'general',
    title: '暂停通知',
    keywords: ['通用', '通知', '暂停', '免打扰', '静音', 'snooze'],
  },
  {
    id: 'check-update',
    section: 'general',
    title: '软件更新',
    keywords: ['通用', '更新', '升级', '版本', '检查更新', 'update', 'upgrade'],
  },
  {
    id: 'cache-usage',
    section: 'general',
    title: '缓存占用',
    keywords: ['通用', '缓存', '清理', '清除', '空间', '占用', '磁盘', 'cache'],
  },
  // 外观
  {
    id: 'theme',
    section: 'appearance',
    title: '主题',
    keywords: ['外观', '深色', '浅色', '暗色', '夜间', 'dark', 'light'],
  },
  {
    id: 'zoom',
    section: 'appearance',
    title: '页面缩放',
    keywords: ['外观', '缩放', '放大', '缩小', 'zoom'],
  },
  {
    id: 'font-size',
    section: 'appearance',
    title: '字号',
    keywords: ['外观', '字号', '文字大小', '字体', 'font'],
  },
  {
    id: 'icon',
    section: 'appearance',
    title: '应用图标',
    keywords: ['外观', '图标', 'logo', 'icon'],
  },
  // 快捷键
  {
    id: 'shortcuts',
    section: 'shortcuts',
    title: '快捷键',
    keywords: ['快捷键', '键位', '按键', '热键', 'shortcut', 'key', 'keybinding'],
  },
  // 工作区
  {
    id: 'work-directory',
    section: 'workspace',
    title: '工作目录',
    keywords: ['工作区', '目录', '文件夹', '保存位置', '笔记位置', 'folder'],
  },
  {
    id: 'reset-layout',
    section: 'workspace',
    title: '布局重置',
    keywords: ['工作区', '布局', '重置', '分屏', '标签', 'reset'],
  },
  // 已归档
  {
    id: 'archived-chats',
    section: 'archived',
    title: '已归档对话',
    keywords: ['归档', '恢复', '对话', '永久删除', '全部删除', 'archive'],
  },
  // 模型服务
  {
    id: 'providers',
    section: 'providers',
    title: '模型供应商',
    keywords: ['模型', 'llm', 'ai', 'api', '提供商', '供应商', '密钥', 'key', '推理'],
  },
  // 这些能力已并入模型分组；「插件」仍作为搜索同义词保留
  {
    id: 'capabilities',
    section: 'capabilities',
    title: '内置能力',
    keywords: ['插件', '能力', '工具', '开关', '权限', 'tool', 'capability'],
  },
  {
    id: 'commands',
    section: 'commands',
    title: '自定义指令',
    keywords: ['插件', '指令', '提示词', 'prompt', '斜杠', '命令', 'command'],
  },
  {
    id: 'instruction',
    section: 'commands',
    title: '全局指令',
    keywords: ['插件', '指令', '附加指令', '全局指令', '长期偏好', '人格', '风格', 'instruction'],
  },
  {
    id: 'skills',
    section: 'skills',
    title: 'Skills',
    keywords: ['插件', 'skills', '技能'],
  },
  {
    id: 'mcp',
    section: 'mcp',
    title: 'MCP Server',
    keywords: ['插件', 'mcp', '服务器', 'server'],
  },
  {
    id: 'packages',
    section: 'packages',
    title: 'Pi Packages',
    keywords: ['插件', '扩展', 'extension', 'package', 'pi', 'npm', '社区', '包'],
  },
  {
    id: 'remote-connections',
    section: 'remotes',
    title: '远程连接',
    keywords: ['远程', 'ssh', '主机', '服务器', '连接', 'remote'],
  },
  // 关于
  { id: 'about', section: 'about', title: '关于', keywords: ['版本', '更新', 'credits', '关于'] },
  {
    id: 'privacy',
    section: 'privacy',
    title: '隐私条款',
    keywords: ['隐私', '数据', '安全', '条款', 'privacy'],
  },
  {
    id: 'terms',
    section: 'terms',
    title: '使用条款',
    keywords: ['条款', '责任', '免责', '许可', '开源', 'terms'],
  },
];

/** 分区标题的当前语言版本：英文包里没有就用中文原文。 */
export function settingsSectionLabel(section: SettingsSectionId): string {
  return translate(
    useLocaleStore.getState().locale,
    `settings.section.${section}`,
    settingsSectionLabels[section],
  );
}

/** 分区摘要的当前语言版本：英文包里没有就用中文原文。 */
export function settingsSectionSummary(section: SettingsSectionId): string {
  return translate(
    useLocaleStore.getState().locale,
    `settings.sectionSummary.${section}`,
    settingsSectionSummaries[section],
  );
}

/**
 * 分组标题（基本 / 数据 / 模型 / 关于）的当前语言版本。
 *
 * 按分组 id 查（basic/data/model/about），不是按显示文字 —— 显示文字是翻译过的，
 * 拿它当键就永远查不到译文，最后把原始 key 当兜底显示出来。
 */
export function settingsGroupLabel(group: string): string {
  return translate(
    useLocaleStore.getState().locale,
    `settings.group.${group}`,
    SETTINGS_GROUP_LABELS[group] ?? group,
  );
}

export const settingsSectionLabels: Record<SettingsSectionId, string> = {
  general: '通用',
  appearance: '外观',
  shortcuts: '快捷键',
  workspace: '工作区',
  archived: '已归档',
  remotes: '远程',
  devices: '设备连接',
  providers: '模型供应商',
  capabilities: '内置能力',
  commands: '自定义指令',
  skills: 'Skills',
  mcp: 'MCP Server',
  packages: 'Pi Packages',
  about: '关于',
  privacy: '隐私条款',
  terms: '使用条款',
};

/** 分组 id → 中文兜底。英文在语言包里（settings.group.basic 等）。 */
const SETTINGS_GROUP_LABELS: Record<string, string> = {
  basic: '基本',
  data: '数据',
  model: '模型',
  about: '关于',
};

/** 全局搜索 setting 入口的分组摘要（与设置内搜索共用同一份关键词）。 */
export const settingsSectionSummaries: Record<SettingsSectionId, string> = {
  general: '开机自启动与系统通知',
  appearance: '主题、缩放、字号与图标',
  shortcuts: '查看与修改快捷键',
  workspace: '工作目录与布局',
  archived: '恢复或永久删除已归档对话',
  devices: '配对码配对设备，撤销授权',
  remotes: 'SSH 远程主机与连接',
  providers: 'AI 模型与 API 提供商',
  capabilities: '内置 Agent 能力开关',
  commands: '全局指令与快捷指令模板',
  skills: '工作目录中的技能',
  mcp: 'MCP 服务器与工具',
  packages: 'Pi 社区扩展、技能与提示模板',
  about: '版本信息',
  privacy: '数据存放与外发说明',
  terms: '使用本软件的责任划分',
};

/** 按分类聚合的全局搜索设置入口（分类名 + 摘要 + 全部选项标题与关键词参与匹配）。 */
export function settingsResultsFor(query: string): GlobalSearchResult[] {
  const locale = useLocaleStore.getState().locale;
  const keyword = query.trim().toLowerCase();
  const sections = Object.keys(settingsSectionLabels) as SettingsSectionId[];
  return sections
    .map((section) => {
      const items = settingsSearchItems.filter((item) => item.section === section);
      const haystack = [
        // 中英文都进检索串：英文界面下用户也会按分区名找。
        settingsSectionLabels[section],
        settingsSectionLabel(section),
        settingsSectionSummaries[section],
        ...items.flatMap((item) => [item.title, ...item.keywords]),
      ]
        .join(' ')
        .toLowerCase();
      return { section, haystack };
    })
    .filter(({ haystack }) => !keyword || haystack.includes(keyword))
    .map(({ section }) => ({
      kind: 'setting' as const,
      id: section,
      title: settingsSectionLabel(section),
      subtitle: `${translate(locale, 'search.settings', '设置')} · ${settingsSectionSummary(section)}`,
      target: { page: 'settings' as const, section },
    }));
}
