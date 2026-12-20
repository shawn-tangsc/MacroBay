/**
 * 产品薄装配：数据变化发射机制已迁入 `@capabilities/data-sources`
 * （`application/intelligenceDataChangedEmitter`）。这里只注入产品 id 与作业映射表。
 */
import {
  createIntelligenceDataChangedEmitter as createBase,
  type DataChangedEmitterDeps
} from '@capabilities/data-sources'

import { intelligenceDataChangedTarget } from './dataChangedJobMap'

const PRODUCT_ID = 'market-intelligence'

export type IntelligenceDataChangedEmitterDeps = Omit<DataChangedEmitterDeps, 'productId' | 'resolveTarget'>

export function createIntelligenceDataChangedEmitter(deps: IntelligenceDataChangedEmitterDeps) {
  return createBase({
    ...deps,
    productId: PRODUCT_ID,
    resolveTarget: intelligenceDataChangedTarget
  })
}
