/**
 * 产品侧薄装配（application 第十一批）：情报事件发布器已迁入
 * `capabilities/intelligence/application/intelligenceEventPublisher.ts`；这里只注入本产品 id。
 */
import type { EventBusRuntime } from '@platform/message-bus'
import {
  createIntelligenceEventPublisher as createBase,
  type IntelligenceEventPublisher
} from '@capabilities/intelligence'

export type { IntelligenceEventPublisher, IntelligenceEventSourceHealth } from '@capabilities/intelligence'

const PRODUCT_ID = 'market-intelligence'

export function createIntelligenceEventPublisher(eventBus: EventBusRuntime): IntelligenceEventPublisher {
  return createBase(eventBus, PRODUCT_ID)
}
