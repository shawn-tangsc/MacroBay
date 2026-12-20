/**
 * 产品薄装配：冻结闸机制已迁入 `@platform/ai/analysis-run/freeze/analysisFreezeTriggerGuard`；
 * 这里只注入本产品允许带「按条触发指针」的两种来路（按条解读的 analysisKind 与对应模块 id）。
 */
import { createTriggerPointerGuard } from '@platform/ai/analysis-run/freeze/analysisFreezeTriggerGuard'

const accepts = createTriggerPointerGuard({ analysisKind: 'news', moduleId: 'news-sentiment' })

export function acceptsNewsTriggerPointer(input: Readonly<{
  triggeredItemId?: string
  analysisKind?: string
  moduleId?: string
}>): boolean {
  return accepts(input)
}
