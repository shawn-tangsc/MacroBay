import { describe, expect, it } from 'vitest'

import { eligibleInstruments, priceBasisFor, cryptoPriceBasis, usEquityPriceBasis } from './assetConfig'

describe('event-trade 品种配置与 priceBasis', () => {
  it('币缺省现货、切到永续后换成标记价 priceBasis', () => {
    expect(priceBasisFor('btc')).toEqual({
      market: 'crypto-spot',
      instrument: 'btc',
      sourceId: 'binance-spot-market',
      venue: 'binance-spot',
      symbol: 'BTCUSDT',
      quoteCurrency: 'USDT'
    })
    expect(priceBasisFor('eth', { crypto: { btc: 'spot', eth: 'perp' } })).toEqual({
      market: 'crypto-perp',
      instrument: 'eth',
      sourceId: 'binance-futures-positioning',
      venue: 'binance-usdm-futures',
      symbol: 'ETHUSDT',
      quoteCurrency: 'USDT',
      priceKind: 'mark-price'
    })
  })

  it('美股按池内交易所映射 venue，池外回 undefined', () => {
    expect(usEquityPriceBasis('QQQ')).toMatchObject({ market: 'us-equity', sourceId: 'twelve-data-market', venue: 'nasdaq', symbol: 'QQQ', quoteCurrency: 'USD' })
    expect(usEquityPriceBasis('SPY')).toMatchObject({ venue: 'nyse-arca', symbol: 'SPY' })
    expect(usEquityPriceBasis('AMD' as never)).toBeUndefined()
    expect(priceBasisFor('AMD' as never)).toBeUndefined()
  })

  it('非法配置值退回缺省现货；品种闭集 = 币 + 美股 10 只', () => {
    expect(cryptoPriceBasis('btc', 'spot').market).toBe('crypto-spot')
    const list = eligibleInstruments({ crypto: { btc: 'bogus', eth: 'perp' } })
    expect(list.slice(0, 2)).toEqual(['btc', 'eth'])
    expect(list).toHaveLength(12)
    expect(list).toContain('NVDA')
  })
})
