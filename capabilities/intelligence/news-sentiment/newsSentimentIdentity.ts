import type { NotificationAction } from '@platform/notifications/contracts/notificationContracts'

import type { NotificationEventPort } from '../contracts/newsSentimentPorts'
import { INTELLIGENCE_PRODUCT_ID } from '../contracts/intelligenceIdentity'

/**
 * 舆情的产品身份（2026-12-21，§4.1.19 ②）。
 *
 * `productId` 由平台按 `product.manifest.id` 经 `configureIntelligenceRuntime` 的 `productId` 端口
 * 注入（能力包不写死产品 id）。未配置时（单测/独立调用）回落到包内既有的身份常量
 * `INTELLIGENCE_PRODUCT_ID`——值与原通知事件 id 逐字一致，行为不变。
 *
 * 拼出来的两样东西必须逐字等于搬移前的旧值：
 * - 任务 id 前缀：`<productId>.news-sentiment`、`<productId>.news-admission`；
 * - 到达通知：事件 id `<productId>.news.item-arrived` 与「打开舆情」动作（标签键 + deeplink）。
 */
let configuredProductId: string | undefined

export function configureNewsSentimentProductId(productId: string | undefined): void {
  configuredProductId = productId
}

export function newsSentimentProductId(): string {
  return configuredProductId ?? INTELLIGENCE_PRODUCT_ID
}

export function newsSentimentTaskIdPrefixes(): Readonly<{ sentiment: string; admission: string }> {
  const productId = newsSentimentProductId()
  return { sentiment: `${productId}.news-sentiment`, admission: `${productId}.news-admission` }
}

export function createNewsSentimentNotificationEvent(): NotificationEventPort {
  const productId = newsSentimentProductId()
  const action: NotificationAction = Object.freeze({
    id: 'open-sentiment',
    kind: 'open' as const,
    labelRef: Object.freeze({
      scope: 'product' as const,
      productId,
      key: `notification.action.${productId}.open-sentiment`
    }),
    deeplink: Object.freeze({
      scope: 'product' as const,
      productId,
      // 产品只有一个一级页（情报），壳层按 productId 把它解析成那条 routePath。
      pageId: 'intelligence'
    })
  })
  return { eventTypeId: `${productId}.news.item-arrived`, action }
}
