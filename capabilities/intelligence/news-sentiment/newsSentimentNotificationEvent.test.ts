import { describe, expect, it } from 'vitest'

import { configureNewsSentimentProductId } from './newsSentimentIdentity'
import { createNewsSentimentNotificationEvent } from './newsSentimentPortAdapters'

/**
 * P5 值级断言（2026-12-19）：到达提醒的事件身份，
 * 拼出来必须**逐字等于**搬移前写在 `newsArrivalNotice` 里的那份。
 *
 * 2026-12-21 起身份由能力包按注入的 productId 派生（`configureIntelligenceRuntime({ productId })`），
 * 未注入时回落到包内既有身份常量；这里用字面量钉住旧值，不 import 产品目录。
 */
describe('news sentiment notification event identity', () => {
  it('carries the same event id the producer gate has always seen', () => {
    expect(createNewsSentimentNotificationEvent().eventTypeId)
      .toBe('market-intelligence.news.item-arrived')
  })

  it('carries the same open-sentiment action as before the move', () => {
    expect(createNewsSentimentNotificationEvent().action).toEqual({
      id: 'open-sentiment',
      kind: 'open',
      labelRef: {
        scope: 'product',
        productId: 'market-intelligence',
        key: 'notification.action.market-intelligence.open-sentiment'
      },
      deeplink: {
        scope: 'product',
        productId: 'market-intelligence',
        pageId: 'intelligence'
      }
    })
  })

  it('产品身份注入后事件 id 与动作跟着 productId 走（不写死）', () => {
    try {
      configureNewsSentimentProductId('sample-product')
      const event = createNewsSentimentNotificationEvent()
      expect(event.eventTypeId).toBe('sample-product.news.item-arrived')
      expect(event.action.labelRef).toMatchObject({
        productId: 'sample-product',
        key: 'notification.action.sample-product.open-sentiment'
      })
    } finally {
      configureNewsSentimentProductId(undefined)
    }
  })
})
