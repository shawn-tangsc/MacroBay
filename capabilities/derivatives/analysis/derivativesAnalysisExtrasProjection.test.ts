import { describe, expect, it } from 'vitest'

import type { AgentFact } from '@platform/ai/analysis-run'

import type { DerivativesAnalysisExtras } from '../contracts/derivativesAnalysisExtras'
import { projectDerivativesAnalysisExtras } from './derivativesAnalysisExtrasProjection'

const asOf = '2026-12-24T02:00:00.000Z'
const observedAt = '2026-12-24T01:58:00.000Z'

function extras(overrides: Partial<DerivativesAnalysisExtras> = {}): DerivativesAnalysisExtras {
  const premium = { state: 'available' as const, observedAt, value: {
    nextFundingTime: '2026-12-24T08:00:00.000Z',
    estimatedFundingRatePercent: 0.0123,
    basisRatePercent: 0.0045
  } }
  const bands = { state: 'available' as const, observedAt, value: {
    levels: [
      { price: 99_000, notionalUsd: 100_000_000 },
      { price: 99_300, notionalUsd: 50_000_000 },
      { price: 101_000, notionalUsd: 80_000_000 }
    ],
    totalNotionalUsd: 230_000_000,
    markPrice: 100_000
  } }
  const percentiles = { state: 'available' as const, observedAt: asOf, value: {
    openInterestChange4hPct: 2.1,
    openInterestChange4hPercentile: 88.5,
    openInterestChange24hPercentile: 91.2,
    fundingRatePercentile: 70.1,
    ratioTopPositionsPercentile: 82.3,
    gaps: [] as const
  } }
  return {
    asOf,
    premiumIndex: { state: 'available', btc: premium, eth: premium },
    liquidationBands: { state: 'available', btc: bands, eth: bands },
    percentiles: { state: 'available', btc: percentiles, eth: percentiles },
    ...overrides
  }
}

function project(value: DerivativesAnalysisExtras | undefined) {
  const facts: AgentFact[] = []
  const caveats = new Set<string>()
  projectDerivativesAnalysisExtras({ extras: value, asOf, facts, caveats })
  return { facts, caveats }
}

describe('X4 derivatives 分析读数投影：带 as-of、估算 caveat、缺不补 0', () => {
  it('premiumIndex：nextFundingTime / 预估费率 / 基差按 BTC、ETH 各一条，带来源与时刻', () => {
    const { facts, caveats } = project(extras())
    for (const metric of ['funding-estimated-rate-percent', 'funding-next-settlement-at', 'funding-basis-rate-percent']) {
      const rows = facts.filter((entry) => entry.metric === metric)
      expect(rows).toHaveLength(2)
      expect(rows.map((entry) => entry.subject).sort()).toEqual(['BTC', 'ETH'])
      expect(rows.every((entry) => entry.sourceId === 'binance-futures-positioning')).toBe(true)
      expect(rows.every((entry) => entry.observedAt === observedAt && entry.asOf === asOf)).toBe(true)
    }
    expect(facts.find((entry) => entry.metric === 'funding-estimated-rate-percent')?.value).toBe(0.0123)
    expect(facts.find((entry) => entry.metric === 'funding-next-settlement-at')).toMatchObject({
      value: '2026-12-24T08:00:00.000Z', unit: 'UTC'
    })
    expect(caveats.has('derivatives-liquidation-bands-estimated')).toBe(true)
  })

  it('强平带：上下沿/带厚/距现价/当轮合计都出，必带「估算 · 非交易所强平数据」caveat', () => {
    const { facts, caveats } = project(extras())
    const btc = facts.filter((entry) => entry.subject === 'BTC' && entry.metric.startsWith('liquidation-'))
    const metric = (name: string) => btc.find((entry) => entry.metric === name)
    expect(metric('liquidation-map-total-notional-usd')?.value).toBe(230_000_000)
    // 99_000 / 99_300 两档中心距 300 并入一条带：low 98_850 / high 99_450，金额 150_000_000
    expect(metric('liquidation-band-below-low-usd')?.value).toBeCloseTo(98_850)
    expect(metric('liquidation-band-below-high-usd')?.value).toBeCloseTo(99_450)
    expect(metric('liquidation-band-below-notional-usd')?.value).toBe(150_000_000)
    expect(metric('liquidation-band-below-distance-pct')?.value).toBeCloseTo(((100_000 - 99_450) / 100_000) * 100)
    expect(metric('liquidation-band-above-low-usd')?.value).toBeCloseTo(100_850)
    expect(metric('liquidation-band-above-high-usd')?.value).toBeCloseTo(101_150)
    expect(metric('liquidation-band-above-distance-pct')?.value).toBeCloseTo(((100_850 - 100_000) / 100_000) * 100)
    expect(caveats.has('derivatives-liquidation-bands-estimated')).toBe(true)
    expect(caveats.has('derivatives-liquidation-bands-mark-price-unavailable')).toBe(false)
  })

  it('现价落在强平带内：该带不被丢弃，上下两侧都给这条带并记到近侧边的距离', () => {
    const base = extras()
    const btc = base.liquidationBands.btc
    if (btc?.state !== 'available') throw new Error('fixture-unavailable')
    const inside = { state: 'available' as const, observedAt, value: {
      levels: btc.value.levels,
      totalNotionalUsd: btc.value.totalNotionalUsd,
      markPrice: 99_000
    } }
    const { facts } = project(extras({
      liquidationBands: { state: 'available', btc: inside, eth: inside }
    }))
    const btcFacts = facts.filter(entry => entry.subject === 'BTC' && entry.metric.startsWith('liquidation-band-'))
    const metric = (name: string) => btcFacts.find(entry => entry.metric === name)
    // 99_000 落在 98_850–99_450（150M）这条带内；近侧边是 98_850，距离 150 / 99_000。
    const edgeDistance = ((99_000 - 98_850) / 99_000) * 100
    for (const side of ['below', 'above']) {
      expect(metric(`liquidation-band-${side}-low-usd`)?.value).toBeCloseTo(98_850)
      expect(metric(`liquidation-band-${side}-high-usd`)?.value).toBeCloseTo(99_450)
      expect(metric(`liquidation-band-${side}-notional-usd`)?.value).toBe(150_000_000)
      expect(metric(`liquidation-band-${side}-distance-pct`)?.value).toBeCloseTo(edgeDistance)
    }
    // 不再因为现价在带内而把上方带跳到 100_850–101_150。
    expect(metric('liquidation-band-above-low-usd')?.value).not.toBeCloseTo(100_850)
  })

  it('缺标记价：不写距离事实（也不拿快照 last_price 顶），只留合计并记具名 caveat', () => {
    const value = extras()
    const noMark = { state: 'available' as const, observedAt, value: {
      levels: value.liquidationBands.btc!.state === 'available' ? value.liquidationBands.btc!.value.levels : [],
      totalNotionalUsd: 230_000_000
    } }
    const { facts, caveats } = project(extras({
      liquidationBands: { state: 'available', btc: noMark, eth: noMark }
    }))
    expect(facts.some((entry) => entry.metric.includes('distance'))).toBe(false)
    expect(facts.some((entry) => entry.metric.startsWith('liquidation-band-'))).toBe(false)
    expect(facts.filter((entry) => entry.metric === 'liquidation-map-total-notional-usd')).toHaveLength(2)
    expect(caveats.has('derivatives-liquidation-bands-mark-price-unavailable')).toBe(true)
    expect(caveats.has('derivatives-liquidation-bands-estimated')).toBe(true)
  })

  it('分位：有值才写事实，样本不足的 metric 不写分位、记对应具名缺口', () => {
    const gaps = ['open-interest-change-24h', 'funding-rate', 'long-short-ratio-top-position'] as const
    const partial = { state: 'available' as const, observedAt: asOf, value: {
      openInterestChange4hPct: 2.1,
      openInterestChange4hPercentile: 88.5,
      gaps
    } }
    const { facts, caveats } = project(extras({
      percentiles: { state: 'available', btc: partial, eth: partial }
    }))
    expect(facts.some((entry) => entry.metric === 'open-interest-change-4h-percentile')).toBe(true)
    expect(facts.some((entry) => entry.metric === 'open-interest-change-24h-percentile')).toBe(false)
    expect(facts.some((entry) => entry.metric === 'funding-rate-percentile')).toBe(false)
    expect(facts.some((entry) => entry.metric === 'long-short-ratio-top-position-percentile')).toBe(false)
    expect(caveats.has('derivatives-percentile-oi-insufficient-samples')).toBe(true)
    expect(caveats.has('derivatives-percentile-funding-insufficient-samples')).toBe(true)
    expect(caveats.has('derivatives-percentile-ratio-insufficient-samples')).toBe(true)
  })

  it('读不到 / 过期 / 没有各自记缺口且一条事实都不补 0', () => {
    const stale = { state: 'stale' as const, observedAt }
    const empty = { state: 'empty' as const }
    const unavailable = { state: 'unavailable' as const }
    const { facts, caveats } = project(extras({
      premiumIndex: { state: 'stale', btc: stale, eth: unavailable },
      liquidationBands: { state: 'empty', btc: empty, eth: stale },
      percentiles: { state: 'unavailable', btc: unavailable, eth: empty }
    }))
    expect(facts).toHaveLength(0)
    expect(caveats.has('derivatives-premium-index-stale')).toBe(true)
    expect(caveats.has('derivatives-premium-index-unavailable')).toBe(true)
    expect(caveats.has('derivatives-liquidation-bands-empty')).toBe(true)
    expect(caveats.has('derivatives-liquidation-bands-stale')).toBe(true)
    expect(caveats.has('derivatives-percentiles-unavailable')).toBe(true)
    expect(caveats.has('derivatives-liquidation-bands-estimated')).toBe(false)
  })

  it('extras 整体没给：记 query-unavailable，不编任何事实', () => {
    const { facts, caveats } = project(undefined)
    expect(facts).toHaveLength(0)
    expect(caveats.has('query-unavailable')).toBe(true)
  })
})
