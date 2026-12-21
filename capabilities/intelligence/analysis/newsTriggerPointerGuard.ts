import { createTriggerPointerGuard } from '@platform/ai/analysis-run/freeze/analysisFreezeTriggerGuard'

/**
 * 冻结载荷允许携带「按条触发指针」的两种来路（R39）：手动按条解读与重点舆情模块信号。
 * 规则属于申猴的新闻解读，机制在 platform/ai/analysis-run/freeze/analysisFreezeTriggerGuard。
 */
export type NewsTriggerPointerInput = Readonly<{
  triggeredItemId?: string
  analysisKind?: string
  moduleId?: string
}>

const accepts = createTriggerPointerGuard({ analysisKind: 'news', moduleId: 'news-sentiment' })

/** 真值 = 允许带 triggeredItemId；没有指针的载荷与本闸无关。 */
export function acceptsNewsTriggerPointer(input: NewsTriggerPointerInput): boolean {
  return accepts(input)
}
