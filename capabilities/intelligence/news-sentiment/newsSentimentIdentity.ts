import type { NotificationAction } from '@platform/notifications/contracts/notificationContracts'

import type { NotificationEventPort } from '../contracts/newsSentimentPorts'
import { INTELLIGENCE_PRODUCT_ID } from '../contracts/intelligenceIdentity'

/**
 * 舆情的产品身份（2026-12-21，§4.1.19 ②）。
 *
 * 两类身份分开：
 * - **任务 id 前缀**（`<productId>.news-sentiment`）：`productId` 由平台按当前产品身份注入，
 *   随产品改名走；
 * - **通知事件 / 动作键 / 深链 productId**：属于通知命名空间，必须与批准表和通知目录的事件 id
 *   逐字一致，固定用包内身份常量 `INTELLIGENCE_PRODUCT_ID`（即 manifest 的
 *   `notificationNamespace`），不跟着产品改名或 `productId` 走。
 *
 * 通知事件 id `<legacy-namespace>.news.item-arrived` 与动作键
 * `notification.action.<legacy-namespace>.open-sentiment` 必须与批准表/产品目录键一致。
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
  const productId = INTELLIGENCE_PRODUCT_ID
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
