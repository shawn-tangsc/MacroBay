import { describe, expect, it } from 'vitest'

import { withPercentilePeriods } from './percentilePeriods'

const AS_OF = '2026-12-26T09:05:00.000Z'
const lookupOf = (ports: Record<string, unknown>) => ({
  get: <T = unknown>(capabilityId: string): T | undefined => ports[capabilityId] as T | undefined
})

describe('R5 分位期次补充：从同源序列取各指标最近 observedAt，不用查询时刻冒充', () => {
  it('资金费率/OI 各自最新点与多空比最新桶作 periodByMetric；取值不改、只补期次', async () => {
    const raw = {
      percentiles: {
        state: 'available',
        btc: { state: 'available', observedAt: AS_OF, value: { fundingRatePercentile: 96 } },
        eth: { state: 'empty' }
      }
    }
    const result = await withPercentilePeriods(lookupOf({
      derivatives: {
        funding: {
          queryFundingRateHistory: async () => ({
            state: 'available',
            btc: [{ observedAt: '2026-12-26T08:00:00.000Z', ratePercent: 0.02 }],
            eth: []
          }),
          queryOpenInterestHistory: async () => ({
            state: 'available',
            btc: [{ observedAt: '2026-12-26T08:45:00.000Z', notionalUsd: 1 }],
            eth: []
          })
        },
        queryLongShortRatio: async () => ({
          state: 'available', asOf: AS_OF, asset: 'btc',
          points: { topPositions: [{ observedAt: '2026-12-26T08:00:00.000Z', ratio: 1.2 }] }
        })
      }
    }), AS_OF, raw) as { percentiles: { btc: { observedAt: string; periodByMetric: Record<string, string>; value: Record<string, number> } } }
    expect(result.percentiles.btc.observedAt).toBe(AS_OF)
    expect(result.percentiles.btc.value).toEqual({ fundingRatePercentile: 96 })
    expect(result.percentiles.btc.periodByMetric).toEqual({
      fundingRatePercentile: '2026-12-26T08:00:00.000Z',
      openInterestChange4hPercentile: '2026-12-26T08:45:00.000Z',
      openInterestChange24hPercentile: '2026-12-26T08:45:00.000Z',
      ratioTopPositionsPercentile: '2026-12-26T08:00:00.000Z'
    })
  })

  it('同源序列读不到：不伪造期次（periodByMetric 缺席该指标，监听不拿查询时刻触发）', async () => {
    const raw = {
      percentiles: {
        state: 'available',
        btc: { state: 'available', observedAt: AS_OF, value: { fundingRatePercentile: 96 } }
      }
    }
    const result = await withPercentilePeriods(lookupOf({
      derivatives: { funding: { queryFundingRateHistory: async () => ({ state: 'unavailable' }) } }
    }), AS_OF, raw) as { percentiles: { btc: { periodByMetric: Record<string, string> } } }
    expect(result.percentiles.btc.periodByMetric.fundingRatePercentile).toBeUndefined()
  })

  it('stale / 非 available 原样返回', async () => {
    const raw = { percentiles: { state: 'stale' } }
    expect(await withPercentilePeriods(lookupOf({}), AS_OF, raw)).toBe(raw)
  })
})
