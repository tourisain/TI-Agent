import { LLM_MODEL_LIMIT } from '../../../../shared/llm-presets';
import { t } from '../../../app/i18n';

/** 勾选结果按检测列表顺序回传；列表外的勾选（换过服务商后的残留）自然被丢掉。 */
export function selectedModels(options: string[], checked: ReadonlySet<string>): string[] {
  return options.filter((id) => checked.has(id));
}

/** 写入配置前的上限收敛；提示文案与设置页同一套，避免两处说法不一致。 */
export function capModels(
  picked: string[],
  limit = LLM_MODEL_LIMIT,
): { models: string[]; notice: string } {
  if (picked.length <= limit)
    return {
      models: picked,
      notice: t('auto.d0cff0a7', '已导入 {{0}} 个模型', { 0: picked.length }),
    };
  return {
    models: picked.slice(0, limit),
    notice: t('auto.9cf5f5ca', '模型数量过多，最多保留 {{0}} 个，{{1}} 个未导入', {
      0: limit,
      1: picked.length - limit,
    }),
  };
}
