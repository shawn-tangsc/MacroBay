/**
 * 产品薄装配：事件接线机制已迁入 `@capabilities/data-sources`
 * （`application/registerIntelligenceDataChanged`）。这里只注入产品的作业映射表。
 */
import { registerIntelligenceDataChangedEvents as registerBase } from '@capabilities/data-sources'

import { intelligenceDataChangedTarget } from './dataChangedJobMap'

export function registerIntelligenceDataChangedEvents(productId: string): void {
  registerBase(productId, { resolveTarget: intelligenceDataChangedTarget })
}
