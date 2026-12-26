import { describe, expect, it, vi } from 'vitest'
import type { AgentFact } from '@platform/ai/analysis-run'

import {
  DERIVATIVES_COCKPIT_CAVEATS as CAVEAT,
  DERIVATIVES_COCKPIT_FACT_METRIC_LIST,
  DERIVATIVES_COCKPIT_FACT_METRICS as METRIC,
  DERIVATIVES_COCKPIT_SOURCE_IDS as SOURCE,
  type DerivativesCockpitReadUnavailable
} from '../contracts/cockpitFacts'
import type { CockpitReadings } from '../cockpit/readCockpitReadings'
import {
  projectDerivativesCockpitFacts,
  type DerivativesCockpitReadService
} from './derivativesCockpitProjection'

const AS_OF = '2026-12-26T00:00:00.000Z'

function empty(): Readonly<{ state: 'empty'; asOf: string; stale: boolean }> {
  return { state: 'empty', asOf: AS_OF, stale: false }
}

function readings(
  asset: 'btc' | 'eth',
  overrides: Partial<CockpitReadings> = {}
): CockpitReadings {
  return {
    asset,
    asOf: AS_OF,
    ratios: empty(),
    netPosition: empty(),
    liquidation: empty(),
    maxPain: empty(),
    whale: empty(),
    basis: empty(),
    fundingArbitrage: empty(),
    volatility: empty(),
    sentiment: empty(),
    risk: empty(),
    openInterest: empty(),
    ...overrides
  }
}

function readyReadings(asset: 'btc' | 'eth'): CockpitReadings {
  return readings(asset, {
    liquidation: {
      state: 'ready',
      value: { coverageHours: 24, longUsd24h: 10_000_000, shortUsd24h: 6_000_000 },
      asOf: '2026-12-21T00:00:00.000Z',
      stale: false
    },
    netPosition: {
      state: 'ready',
      value: [{ bucketMs: Date.parse('2026-12-20T23:00:00.000Z'), netLongBase: 1200, netShortBase: 900 }],
      asOf: '2026-12-20T23:00:00.000Z',
      stale: false
    },
    fundingArbitrage: {
      state: 'ready',
      value: { spreadPp: 0.012, venues: 4, binanceRatePercent8h: 0.01 },
      asOf: AS_OF,
      stale: false
    }
  })
}

function serviceOf(
  byAsset: Readonly<Partial<Record<'btc' | 'eth', CockpitReadings | DerivativesCockpitReadUnavailable>>>
): DerivativesCockpitReadService {
  return {
    readCockpitReadings: vi.fn(async ({ asset }: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>) =>
      byAsset[asset] ?? { state: 'unavailable' as const, failureCode: 'cockpit-readings-query-unavailable' })
  }
}

async function project(service: DerivativesCockpitReadService) {
  const facts: AgentFact[] = []
  const caveats = new Set<string>()
  const summary = await projectDerivativesCockpitFacts({ service, asOf: AS_OF, facts, caveats })
  return { facts, caveats, summary }
}

const fact = (facts: AgentFact[], subject: string, metric: string): AgentFact | undefined =>
  facts.find((entry) => entry.subject === subject && entry.metric === metric)

describe('projectDerivativesCockpitFacts（酉鸡 B10/B11）', () => {
  it('真实强平、净头寸、跨所费率差按资产逐条投影，并标明来源与口径', async () => {
    const { facts, caveats, summary } = await project(serviceOf({
      btc: readyReadings('btc'),
      eth: readyReadings('eth')
    }))

    expect(facts).toHaveLength(DERIVATIVES_COCKPIT_FACT_METRIC_LIST.length * 2)
    expect(summary).toEqual({
      liquidation: 'available',
      netPosition: 'available',
      fundingArbitrage: 'available',
      factCount: facts.length
    })

    const long = fact(facts, 'BTC', METRIC.liquidationLongUsd24h)
    expect(long).toMatchObject({
      domain: 'funding',
      value: 10_000_000,
      unit: 'USD',
      sourceId: SOURCE.exchangeLiquidation,
      observedAt: '2026-12-21T00:00:00.000Z',
      asOf: AS_OF,
      comparability: 'comparable'
    })
    expect(fact(facts, 'ETH', METRIC.liquidationShortUsd24h)).toMatchObject({
      value: 6_000_000,
      unit: 'USD',
      sourceId: SOURCE.exchangeLiquidation
    })
    expect(fact(facts, 'BTC', METRIC.liquidationCoverageHours)).toMatchObject({
      value: 24,
      unit: null,
      sourceId: SOURCE.exchangeLiquidation
    })

    expect(fact(facts, 'BTC', METRIC.netPositionLongBase)).toMatchObject({
      value: 1200,
      unit: 'BTC',
      sourceId: SOURCE.positioningFlows,
      observedAt: '2026-12-20T23:00:00.000Z'
    })
    expect(fact(facts, 'BTC', METRIC.netPositionShortBase)).toMatchObject({
      value: 900,
      unit: 'BTC',
      sourceId: SOURCE.positioningFlows
    })
    expect(fact(facts, 'ETH', METRIC.netPositionLongBase)).toMatchObject({ unit: 'ETH', value: 1200 })
    expect(caveats.has(CAVEAT.netPositionSingleExchange)).toBe(true)

    expect(fact(facts, 'BTC', METRIC.fundingRateSpreadPp)).toMatchObject({
      value: 0.012,
      unit: 'pp',
      sourceId: SOURCE.positioningFlows,
      observedAt: AS_OF
    })
    expect(fact(facts, 'BTC', METRIC.fundingArbitrageVenues)).toMatchObject({
      value: 4,
      unit: null,
      sourceId: SOURCE.positioningFlows
    })
  })

  it('确实没有与读不到分别记 caveat；没有实数就不写事实，不补 0', async () => {
    const { facts, caveats, summary } = await project(serviceOf({
      btc: readings('btc', {
        liquidation: { state: 'empty', asOf: AS_OF, stale: false },
        netPosition: { state: 'empty', asOf: AS_OF, stale: false },
        fundingArbitrage: { state: 'empty', asOf: AS_OF, stale: false }
      })
    }))

    expect(facts).toHaveLength(0)
    expect(summary).toMatchObject({ liquidation: 'empty', netPosition: 'empty', fundingArbitrage: 'empty', factCount: 0 })
    expect(caveats.has(CAVEAT.exchangeLiquidationEmpty)).toBe(true)
    expect(caveats.has(CAVEAT.netPositionEmpty)).toBe(true)
    expect(caveats.has(CAVEAT.fundingArbitrageEmpty)).toBe(true)
    expect(caveats.has(CAVEAT.exchangeLiquidationUnavailable)).toBe(true)
    expect(caveats.has(CAVEAT.netPositionUnavailable)).toBe(true)
    expect(caveats.has(CAVEAT.fundingArbitrageUnavailable)).toBe(true)
  })

  it('读口整份不可用或抛错时三项都记读不到，不拿别的读数顶', async () => {
    const service: DerivativesCockpitReadService = {
      readCockpitReadings: vi.fn(async () => {
        throw new Error('boom')
      })
    }
    const { facts, caveats, summary } = await project(service)

    expect(facts).toHaveLength(0)
    expect(summary).toMatchObject({
      liquidation: 'unavailable',
      netPosition: 'unavailable',
      fundingArbitrage: 'unavailable',
      factCount: 0
    })
    expect(caveats.has(CAVEAT.exchangeLiquidationUnavailable)).toBe(true)
    expect(caveats.has(CAVEAT.netPositionUnavailable)).toBe(true)
    expect(caveats.has(CAVEAT.fundingArbitrageUnavailable)).toBe(true)
    expect(caveats.has(CAVEAT.exchangeLiquidationEmpty)).toBe(false)
  })

  it('只投影交易所真实强平与 B11 读数，不碰估算清算带', async () => {
    const { facts } = await project(serviceOf({ btc: readyReadings('btc') }))
    for (const entry of facts) {
      expect(DERIVATIVES_COCKPIT_FACT_METRIC_LIST).toContain(entry.metric)
      expect(entry.metric).not.toContain('band')
      expect(entry.metric).not.toContain('estimated')
    }
    expect(facts.every((entry) => entry.subject === 'BTC')).toBe(true)
  })

  it('非有限数不写成事实', async () => {
    const broken = readings('btc', {
      liquidation: {
        state: 'ready',
        value: { coverageHours: 24, longUsd24h: Number.NaN, shortUsd24h: 6_000_000 },
        asOf: '2026-12-21T00:00:00.000Z',
        stale: false
      },
      netPosition: {
        state: 'ready',
        value: [{ bucketMs: Number.NaN, netLongBase: 1200, netShortBase: 900 }],
        asOf: AS_OF,
        stale: false
      },
      fundingArbitrage: {
        state: 'ready',
        value: { spreadPp: 0.012, venues: 4, binanceRatePercent8h: 0.01 },
        asOf: AS_OF,
        stale: false
      }
    })
    const { facts, caveats } = await project(serviceOf({ btc: broken }))
    expect(fact(facts, 'BTC', METRIC.liquidationLongUsd24h)).toBeUndefined()
    expect(fact(facts, 'BTC', METRIC.liquidationShortUsd24h)).toBeUndefined()
    expect(fact(facts, 'BTC', METRIC.netPositionLongBase)).toBeUndefined()
    expect(caveats.has(CAVEAT.exchangeLiquidationUnavailable)).toBe(true)
    // B11 费率差本身完好，照常投影。
    expect(fact(facts, 'BTC', METRIC.fundingRateSpreadPp)).toMatchObject({ value: 0.012 })
  })
})
