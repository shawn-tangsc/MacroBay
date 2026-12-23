import { describe, expect, it } from 'vitest'

import {
  PRICE_FAILURE_REASONS as SHARED_PRICE_FAILURE_REASONS,
  type CryptoPerpPriceBasis,
  type PriceFailureReason
} from '@capabilities/shared-contracts'

import {
  PERP_MARK_PRICE_BASES,
  PRICE_FAILURE_REASONS,
  isCryptoPerpPriceBasis,
  perpMarkPriceBasisOf
} from './perpMarkPrice'

/**
 * 收口守卫（2026-12-24）：标记价腿的失败码闭集与 `priceBasis` 类型只认
 * `shared-contracts/instrumentPrice.ts` 一份；derivatives 侧只转出，不再自带副本。
 */
describe('永续标记价契约与统一同源价契约共用一份定义', () => {
  it('失败码闭集与 shared-contracts 是同一个数组（引用相等，不各自维护副本）', () => {
    expect(PRICE_FAILURE_REASONS).toBe(SHARED_PRICE_FAILURE_REASONS)
  })

  it('basis 与类型仍钉在 crypto-perp 标记价口径上，失败码保持闭集', () => {
    const btc: CryptoPerpPriceBasis = perpMarkPriceBasisOf('btc')
    expect(btc).toEqual({
      market: 'crypto-perp', instrument: 'btc', sourceId: 'binance-futures-positioning',
      venue: 'binance-usdm-futures', symbol: 'BTCUSDT', quoteCurrency: 'USDT', priceKind: 'mark-price'
    })
    expect(PERP_MARK_PRICE_BASES.btc).toBe(btc)
    expect(PERP_MARK_PRICE_BASES.eth.symbol).toBe('ETHUSDT')
    expect(isCryptoPerpPriceBasis(btc)).toBe(true)
    expect(isCryptoPerpPriceBasis({ ...btc, symbol: 'ETHUSDT' })).toBe(false)
    const reason: PriceFailureReason = PRICE_FAILURE_REASONS[0]!
    expect(SHARED_PRICE_FAILURE_REASONS).toContain(reason)
    expect(SHARED_PRICE_FAILURE_REASONS).toContain('before-retention')
  })
})
