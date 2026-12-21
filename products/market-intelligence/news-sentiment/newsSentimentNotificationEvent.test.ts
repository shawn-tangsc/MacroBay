import { describe, expect, it } from 'vitest'

import {
  MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS,
  OPEN_SENTIMENT_ACTION_KEY
} from '@products/market-intelligence/catalogs/notificationEventKeys'

import { createNewsSentimentNotificationEvent } from '../application/newsSentimentPortAdapters'

/**
 * P5 值级断言（2026-12-19）：到达提醒的事件身份由产品注入，
 * 拼出来必须**逐字等于**搬移前写在 `newsArrivalNotice` 里的那份。
 *
 * 搬移时把 `eventTypeId` 与「打开舆情」动作从能力包挪到这里：
 * 事件目录只此一处（`notificationEventKeys`），能力包只收值、不解释 productId。
 */
describe('news sentiment notification event identity', () => {
  it('carries the same event id the producer gate has always seen', () => {
    expect(createNewsSentimentNotificationEvent().eventTypeId)
      .toBe(MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS.newsItemArrived)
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
        key: OPEN_SENTIMENT_ACTION_KEY
      },
      deeplink: {
        scope: 'product',
        productId: 'market-intelligence',
        pageId: 'intelligence'
      }
    })
  })
})
