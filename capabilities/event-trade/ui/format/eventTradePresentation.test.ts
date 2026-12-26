import { describe, expect, it } from 'vitest'

import { stopConditionLine } from './eventTradePresentation'
import type { TradeCondition } from '../../contracts/tradeCondition'

const price = (overrides: Partial<Extract<TradeCondition, { kind: 'price' }>> = {}): TradeCondition => ({
  kind: 'price', instrument: 'btc', comparator: 'above', levelRef: 'start-price', ...overrides
})

describe('止损 / 失效条件句子与确认方式一致', () => {
  it('缺省 quote 保持旧句，不写收盘', () => {
    expect(stopConditionLine(price())).toBe('BTC 现货 价格高于起点价（60 分钟窗口）')
    expect(stopConditionLine(price({ confirmation: 'quote' }))).toBe('BTC 现货 价格高于起点价（60 分钟窗口）')
  })

  it('1h-close 写「1 小时收在…以上/以下」，按含边界口径', () => {
    expect(stopConditionLine(price({ confirmation: '1h-close' }))).toBe('BTC 现货 1 小时收在起点价以上（60 分钟窗口）')
    expect(stopConditionLine(price({ confirmation: '1h-close', comparator: 'below' })))
      .toBe('BTC 现货 1 小时收在起点价以下（60 分钟窗口）')
  })

  it('utc-day-close 写 UTC 日线收在…', () => {
    expect(stopConditionLine(price({ confirmation: 'utc-day-close', levelRef: '24h-low', comparator: 'below' })))
      .toBe('BTC 现货 UTC 日线收在24 小时低点以下（60 分钟窗口）')
  })
})
