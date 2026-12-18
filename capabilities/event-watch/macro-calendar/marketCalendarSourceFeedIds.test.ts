import { describe, expect, it } from 'vitest'

import { sourceFeedIdOf } from './marketCalendarSourceFeedIds'

/**
 * R46：期权到期的行来自交易场所（Deribit），既不是官方发布，也不是市场数据源三路。
 *
 * 这条先红后绿：闭集与映射没加时 `sourceFeedIdOf` 返回 `undefined` → 事件 `source` 落
 * `unspecified`（界面把来源画成「未知」），详情里的「仅 Deribit」也就成了空话。
 */
describe('来源 feed id：交易场所', () => {
  it('期权到期事件的来源就是交易场所 feed', () => {
    expect(sourceFeedIdOf({ sourceProviderId: 'deribit-options', eventType: 'financial-event' }))
      .toBe('deribit-options')
  })

  it('认不出的提供方仍是 undefined，不按事件类型塞一个 feed id', () => {
    expect(sourceFeedIdOf({ sourceProviderId: 'some-other-venue', eventType: 'financial-event' }))
      .toBeUndefined()
  })
})
