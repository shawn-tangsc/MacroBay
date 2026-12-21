/**
 * 产品薄装配：舆情判读推送量级/详情量级/到达提醒/素材写口机制已迁入
 * `@capabilities/intelligence`（`analysis/analysisNewsPushMagnitudeWiring`）；
 * 这里只注入本产品的通知事件身份（`createNewsSentimentNotificationEvent`）。
 */
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'
import {
  createNewsArrivalNotifier as createBaseNewsArrivalNotifier,
  createMaterialFirstMagnitudeOf,
  createNewsDetailMagnitudeOf,
  createNewsMaterialWriter,
  createNewsPushMagnitudeOf,
  type NewsArrivalFromMaterials,
  type NewsMagnitudeStore,
  type NewsMaterialStore,
  type NewsPushMagnitudeOf
} from '@capabilities/intelligence'
import { createNewsSentimentNotificationEvent } from '../service/intelligence/news-sentiment/newsSentimentPortAdapters'

export type { NewsMagnitude } from '@capabilities/intelligence'
export {
  createMaterialFirstMagnitudeOf,
  createNewsDetailMagnitudeOf,
  createNewsMaterialWriter,
  createNewsPushMagnitudeOf,
  type NewsArrivalFromMaterials,
  type NewsPushMagnitudeOf
}

export function createNewsArrivalNotifier(input: Readonly<{
  newsMaterials: () => NewsMaterialStore | undefined
  submit: ((request: NotificationSubmitRequest) => Promise<unknown>) | undefined
}>): NewsArrivalFromMaterials {
  return createBaseNewsArrivalNotifier({
    ...input,
    notificationEvent: createNewsSentimentNotificationEvent
  })
}
