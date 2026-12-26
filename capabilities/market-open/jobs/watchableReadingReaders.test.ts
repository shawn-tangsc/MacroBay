import { describe, expect, it } from 'vitest'

import { readConfirmedWatchableReading } from './watchableReadingReaders'

const AS_OF = '2026-12-26T09:05:00.000Z'
const lookupOf = (ports: Record<string, unknown>) => ({
  get: <T = unknown>(capabilityId: string): T | undefined => ports[capabilityId] as T | undefined
})

describe('可监听读数 reader：只返回该周期已确认的当前读数', () => {
  it('derivatives：资金费率取最新结算点、OI 取 7d 小时折叠最新点，按资产取数', async () => {
    const lookup = lookupOf({
      derivatives: {
        funding: {
          queryFundingRateHistory: async () => ({
            state: 'available',
            btc: [
              { observedAt: '2026-12-26T00:00:00.000Z', ratePercent: 0.01 },
              { observedAt: '2026-12-26T08:00:00.000Z', ratePercent: 0.02 }
            ],
            eth: [{ observedAt: '2026-12-26T08:00:00.000Z', ratePercent: -0.03 }]
          }),
          queryOpenInterestHistory: async () => ({
            state: 'available',
            btc: [
              { observedAt: '2026-12-26T07:00:00.000Z', notionalUsd: 1000 },
              { observedAt: '2026-12-26T08:00:00.000Z', notionalUsd: 1100 }
            ],
            eth: [{ observedAt: '2026-12-26T08:00:00.000Z', notionalUsd: 500 }]
          })
        }
      }
    })
    expect(await readConfirmedWatchableReading(
      lookup, { capability: 'derivatives', metric: 'funding-rate-percent', subject: 'BTC' }, AS_OF
    )).toEqual({ value: 0.02, observedAt: '2026-12-26T08:00:00.000Z', sourceId: 'binance-futures-positioning' })
    expect(await readConfirmedWatchableReading(
      lookup, { capability: 'derivatives', metric: 'funding-rate-percent', subject: 'ETH' }, AS_OF
    )).toEqual({ value: -0.03, observedAt: '2026-12-26T08:00:00.000Z', sourceId: 'binance-futures-positioning' })
    expect(await readConfirmedWatchableReading(
      lookup, { capability: 'derivatives', metric: 'open-interest-notional-usd', subject: 'BTC' }, AS_OF
    )).toEqual({ value: 1100, observedAt: '2026-12-26T08:00:00.000Z', sourceId: 'binance-futures-positioning' })
  })

  it('funds-ledger：ETF 取最新交易日、稳定币取当前总供给；sentiment：恐贪与偏斜取最新确认值', async () => {
    const lookup = lookupOf({
      'funds-ledger': {
        queryCapitalConditionsSnapshot: async () => ({
          state: 'available',
          etf: {
            state: 'available', sourceId: 'cryptoetf-etf-flows',
            btc: { rows: [
              { tradingDate: '2026-12-24', netFlowUsd: 100, observedAt: '2026-12-25T00:00:00.000Z' },
              { tradingDate: '2026-12-25', netFlowUsd: -50, observedAt: '2026-12-26T00:00:00.000Z' }
            ] },
            eth: { rows: [] }
          },
          coreStablecoins: { observedAt: '2026-12-26T00:00:00.000Z', currentUsd: 250000000000 }
        })
      },
      sentiment: {
        queryFearGreedSnapshot: async () => ({
          state: 'available', score: 61, observedAt: '2026-12-25T00:00:00.000Z'
        }),
        querySentimentOptionsCard: async () => ({
          optionSkew: { state: 'available', latest: { riskReversal: 1.5, observedAt: '2026-12-25T00:00:00.000Z' } }
        })
      }
    })
    expect(await readConfirmedWatchableReading(
      lookup, { capability: 'funds-ledger', metric: 'etf-net-flow-usd', subject: 'BTC' }, AS_OF
    )).toEqual({ value: -50, observedAt: '2026-12-26T00:00:00.000Z', sourceId: 'cryptoetf-etf-flows' })
    expect(await readConfirmedWatchableReading(
      lookup, { capability: 'funds-ledger', metric: 'current-usd', subject: 'stablecoins' }, AS_OF
    )).toEqual({ value: 250000000000, observedAt: '2026-12-26T00:00:00.000Z', sourceId: 'defillama-stablecoins' })
    expect(await readConfirmedWatchableReading(
      lookup, { capability: 'sentiment', metric: 'fear-greed-index', subject: 'market' }, AS_OF
    )).toEqual({ value: 61, observedAt: '2026-12-25T00:00:00.000Z', sourceId: 'alternative-fear-greed' })
    expect(await readConfirmedWatchableReading(
      lookup, { capability: 'sentiment', metric: 'option-skew-risk-reversal-points', subject: 'market' }, AS_OF
    )).toEqual({ value: 1.5, observedAt: '2026-12-25T00:00:00.000Z', sourceId: 'deribit-options' })
  })

  it('macro-research：日频利率收盘与 10Y−2Y 价差，按 period 做 observedAt', async () => {
    const lookup = lookupOf({
      'macro-research': {
        queryMacroRatesSnapshot: () => ({
          state: 'available',
          readings: [
            { seriesId: 'DGS10', actual: 4.25, period: '2026-12-25' },
            { seriesId: 'DFII10', actual: 1.9, period: '2026-12-25' },
            { seriesId: 'DGS2', actual: 4.05, period: '2026-12-25' },
            { seriesId: 'T10YIE', actual: 2.35, period: '2026-12-25' }
          ],
          spreads: [{ key: 'us10y-minus-us2y', actual: 20, period: '2026-12-25' }]
        })
      }
    })
    expect(await readConfirmedWatchableReading(
      lookup, { capability: 'macro-research', metric: 'us-10y-yield', subject: 'us-treasury' }, AS_OF
    )).toEqual({ value: 4.25, observedAt: '2026-12-25T00:00:00.000Z', sourceId: 'fred-rates-liquidity' })
    expect(await readConfirmedWatchableReading(
      lookup, { capability: 'macro-research', metric: 'us-10y-2y-term-spread', subject: 'us-treasury' }, AS_OF
    )).toEqual({ value: 20, observedAt: '2026-12-25T00:00:00.000Z', sourceId: 'fred-rates-liquidity' })
  })

  it('未注册 / 未接线 / 读不到 / 抛错 → undefined（不当成 0 或已确认）', async () => {
    expect(await readConfirmedWatchableReading(lookupOf({}), {
      capability: 'derivatives', metric: 'funding-rate-percent', subject: 'BTC'
    }, AS_OF)).toBeUndefined()
    expect(await readConfirmedWatchableReading(lookupOf({}), {
      capability: 'derivatives', metric: 'unknown-metric', subject: 'BTC'
    }, AS_OF)).toBeUndefined()
    expect(await readConfirmedWatchableReading(lookupOf({
      derivatives: { funding: { queryFundingRateHistory: async () => { throw new Error('boom') } } }
    }), { capability: 'derivatives', metric: 'funding-rate-percent', subject: 'BTC' }, AS_OF)).toBeUndefined()
    expect(await readConfirmedWatchableReading(lookupOf({
      'funds-ledger': { queryCapitalConditionsSnapshot: async () => ({ state: 'unavailable' }) }
    }), { capability: 'funds-ledger', metric: 'current-usd', subject: 'stablecoins' }, AS_OF)).toBeUndefined()
  })
})
