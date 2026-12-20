import { capabilityAnalysisHookContributions } from '@capabilities/generated/capabilityAnalysisHooks'
import type { ContentCheckSlot } from '@platform/ai/analysis-run/validation/contentChecks'

/**
 * 领域内容校验走各能力的 `contentChecks` 槽位（产品旧路径适配器）：
 * 把生成的各能力贡献里的槽位收成平台校验骨架可消费的列表。
 * 舆情权衡 / 背离 / 价格反应与百分数出处 / 发布与触发锚点 / 日历事件键都由对应能力声明。
 */
export const marketAnalysisContentChecks: readonly ContentCheckSlot[] = Object.freeze(
  capabilityAnalysisHookContributions.flatMap((contribution) => {
    const check = (contribution.slots as { contentChecks?: ContentCheckSlot }).contentChecks
    return check === undefined ? [] : [check as ContentCheckSlot]
  })
)
