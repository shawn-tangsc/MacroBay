import { describe, expect, it } from 'vitest'

import { configureNewsSentimentProductId } from './newsSentimentIdentity'
import { createNewsSentimentNotificationEvent } from './newsSentimentPortAdapters'

/**
 * P5 值级断言（2026-12-19）：到达提醒的事件身份，
 * 拼出来必须**逐字等于**搬移前写在 `newsArrivalNotice` 里的那份。
 *
 * 事件 id / 动作键 / 深链用通知命名空间（manifest 的 `notificationNamespace`，包内常量
 * `INTELLIGENCE_PRODUCT_ID`），任务 id 前缀才跟注入的产品身份走；两边分开，改名时通知
 * 不会与批准表、目录键静默失配。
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

  it('产品改名（productId=crypto）后通知事件 id/动作键/深链仍用通知命名空间，不静默失配批准表', () => {
    try {
      configureNewsSentimentProductId('crypto')
      const event = createNewsSentimentNotificationEvent()
      expect(event.eventTypeId).toBe('market-intelligence.news.item-arrived')
      expect(event.action.labelRef).toMatchObject({
        productId: 'market-intelligence',
        key: 'notification.action.market-intelligence.open-sentiment'
      })
      expect(event.action.deeplink).toMatchObject({
        productId: 'market-intelligence',
        pageId: 'intelligence'
      })
    } finally {
      configureNewsSentimentProductId(undefined)
    }
  })
})
