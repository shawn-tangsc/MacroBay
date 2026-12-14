import { describe, expect, it } from 'vitest'

import { MARKET_ANALYSIS_CONTEXT_CAVEATS, type AgentFact } from '../../../contracts/marketAnalysisContracts'
import type { MacroMarketSnapshotReading } from '../../../contracts/macro/macroMarketSnapshotContracts'
import { macroMarketSnapshotPublicPolicy } from '../../../contracts/macro/macroMarketSnapshotContracts'
import type { MacroMarketSnapshot } from '../macro-market/macroMarketSnapshotQuery'
import {
  MACRO_MARKET_FACT_METRICS,
  MACRO_MARKET_READ_CAVEAT,
  projectMacroMarket
} from './macroMarketFactProjection'
import type { MarketAnalysisDomainObservation } from './domainObservationMerge'

const AS_OF = '2026-09-25T08:30:00.000Z'
const AS_OF_MS = Date.parse(AS_OF)
const SERIES = macroMarketSnapshotPublicPolicy.series

/** A reading shaped exactly like the one `createMacroMarketSnapshotQuery` returns. */
function reading(overrides: Partial<MacroMarketSnapshotReading> & { seriesId: string }): MacroMarketSnapshotReading {
  return {
    level: 100,
    returns: { '15m': 0.1, '1h': 0.2, '24h': 0.4, '7d': 0.3 },
    ...overrides,
    atMs: overrides.atMs ?? AS_OF_MS
  }
}

function dollarReal(overrides: Partial<MacroMarketSnapshotReading> = {}): MacroMarketSnapshotReading {
  return reading({ seriesId: SERIES.dollarIndexReal, level: 102.24, ...overrides })
}

function dollarSynthetic(overrides: Partial<MacroMarketSnapshotReading> = {}): MacroMarketSnapshotReading {
  return reading({ seriesId: SERIES.dollarIndex, level: 101.42, synthetic: true, ...overrides })
}

function gold(overrides: Partial<MacroMarketSnapshotReading> = {}): MacroMarketSnapshotReading {
  return reading({ seriesId: SERIES.gold, level: 4100.5, ...overrides })
}

function snapshot(readings: readonly MacroMarketSnapshotReading[], at = AS_OF): MacroMarketSnapshot {
  return { state: readings.length > 0 ? 'available' : 'empty', asOf: at, readings, caveats: [] }
}

function project(input: MacroMarketSnapshot | undefined, asOf = AS_OF) {
  const facts: AgentFact[] = []
  const caveats = new Set<string>()
  const observations: Partial<Record<'macro', MarketAnalysisDomainObservation>> = {}
  projectMacroMarket(input, asOf, facts, caveats, observations)
  return { facts, caveats, observation: observations.macro! }
}

function metric(facts: readonly AgentFact[], name: string): AgentFact | undefined {
  return facts.find(entry => entry.metric === name)
}

describe('projectMacroMarket', () => {
  it('states the licensed dollar level and every window it can answer, with no synthetic caveat', () => {
    const { facts, caveats, observation } = project(snapshot([dollarReal(), gold()]))

    const level = metric(facts, MACRO_MARKET_FACT_METRICS.dollarIndexLevel)
    expect(level).toMatchObject({
      domain: 'macro', subject: 'usd-index', value: 102.24, unit: 'index-point',
      sourceId: 'twelve-data-market', observedAt: AS_OF, asOf: AS_OF, comparability: 'comparable'
    })
    for (const window of ['15m', '1h', '24h', '7d'] as const) {
      expect(metric(facts, MACRO_MARKET_FACT_METRICS.dollarIndexReturn(window)), window).toMatchObject({
        value: expect.any(Number), unit: 'percent', sourceId: 'twelve-data-market'
      })
    }
    // A real reading never carries the caveat that says the level is ours.
    expect([...caveats]).not.toContain('synthetic-dollar-index')
    expect(observation.caveats).not.toContain('synthetic-dollar-index')
    expect([...caveats]).toContain(MACRO_MARKET_READ_CAVEAT)
    expect(observation).toMatchObject({ queryState: 'available', freshness: 'fresh' })
  })

  it('labels a synthesised dollar level and carries the synthetic caveat with it', () => {
    const { facts, caveats, observation } = project(snapshot([dollarSynthetic(), gold()]))

    expect(metric(facts, MACRO_MARKET_FACT_METRICS.dollarIndexLevel)).toMatchObject({ value: 101.42, unit: 'index-point' })
    expect(metric(facts, MACRO_MARKET_FACT_METRICS.dollarIndexReturn('24h'))).toBeDefined()
    expect(observation.caveats).toContain('synthetic-dollar-index')
    expect([...caveats]).toContain(MACRO_MARKET_READ_CAVEAT)
    // The fact names its own leg, so a reader can tell the synthesis from the index.
    expect(metric(facts, MACRO_MARKET_FACT_METRICS.dollarIndexLevel)?.factId).toContain('synthetic')
  })

  it('drops a real dollar reading that has aged past its own bound and names the gap as stale', () => {
    const expired = dollarReal({ atMs: AS_OF_MS - macroMarketSnapshotPublicPolicy.dollarIndexFreshnessMs - 1 })
    const { facts, caveats, observation } = project(snapshot([expired, gold()]))

    // The expired level is not restated as current: no dollar fact survives at all.
    expect(metric(facts, MACRO_MARKET_FACT_METRICS.dollarIndexLevel)).toBeUndefined()
    expect(facts.some(entry => entry.subject === 'usd-index')).toBe(false)
    expect([...caveats]).toContain(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryStale)
    expect(observation.caveats).toContain(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryStale)
    // Gold is unaffected and the domain still reports what it does hold.
    expect(metric(facts, MACRO_MARKET_FACT_METRICS.goldPrice)).toBeDefined()
    expect(observation.queryState).toBe('available')
  })

  it('never restates an expired licensed dollar as current, even beside the synthesis', () => {
    const expired = dollarReal({ atMs: AS_OF_MS - macroMarketSnapshotPublicPolicy.dollarIndexFreshnessMs - 1 })
    const { facts, caveats, observation } = project(snapshot([expired, dollarSynthetic(), gold()]))

    // The stale real reading is dropped and the gap is named; the labelled row is not substituted for
    // it, because a licensed reading that stopped arriving is not the same fact as a computed one.
    expect(metric(facts, MACRO_MARKET_FACT_METRICS.dollarIndexLevel)).toBeUndefined()
    expect([...caveats]).toContain(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryStale)
    expect(observation.caveats).toContain(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryStale)
  })

  it('prefers a fresh live gold tick and never reads the stored bar as a second price', () => {
    const tickAt = AS_OF_MS - 5_000
    const { facts } = project(snapshot([dollarReal(), gold({ live: { state: 'live', price: '4144.04708', atMs: tickAt } })]))

    const prices = facts.filter(entry => entry.metric === MACRO_MARKET_FACT_METRICS.goldPrice)
    expect(prices).toHaveLength(1)
    expect(prices[0]).toMatchObject({ value: 4144.04708, unit: 'USD/oz', observedAt: new Date(tickAt).toISOString() })
  })

  it.each([
    ['a stale tick', { state: 'stale' as const, price: '4144.04708', atMs: AS_OF_MS - 120_000 }],
    ['a tick beyond the stream bound', { state: 'live' as const, price: '4144.04708', atMs: AS_OF_MS - 120_000 }],
    ['a tick with no price', { state: 'live' as const, price: '0', atMs: AS_OF_MS - 1_000 }]
  ])('falls back to the stored gold bar for %s', (_label, live) => {
    const { facts } = project(snapshot([dollarReal(), gold({ live })]))

    const prices = facts.filter(entry => entry.metric === MACRO_MARKET_FACT_METRICS.goldPrice)
    expect(prices).toHaveLength(1)
    expect(prices[0]).toMatchObject({ value: 4100.5, observedAt: AS_OF })
  })

  it('reads by each reading own instant, so a later read instant alone does not hide it', () => {
    // 快照在 09:00 读，但读数自己的时刻是 08:30（分析边界之内）：这条腿在那一刻已经知道，照用。
    // 旧口径拿「读取时刻 > 边界」整份拒绝，代价是美元与黄金永远进不了分析（2026-12-07 全库 0 行）。
    const { facts } = project(snapshot([dollarReal(), gold()], '2026-09-25T09:00:00.000Z'))
    expect(facts.length).toBeGreaterThan(0)
    expect(metric(facts, MACRO_MARKET_FACT_METRICS.dollarIndexLevel)).toBeDefined()
  })

  it('reports an unwired or empty snapshot as a gap, never as a level', () => {
    const unwired = project(undefined)
    expect(unwired.facts).toEqual([])
    expect(unwired.observation.queryState).toBe('unavailable')

    const empty = project(snapshot([]))
    expect(empty.facts).toEqual([])
    expect(empty.observation.queryState).toBe('empty')
    expect([...empty.caveats]).toContain(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty)
  })

  it('emits no window fact for a window the series cannot answer', () => {
    const { facts } = project(snapshot([dollarReal({ returns: { '15m': 0.1 } })]))

    expect(metric(facts, MACRO_MARKET_FACT_METRICS.dollarIndexReturn('15m'))).toBeDefined()
    expect(metric(facts, MACRO_MARKET_FACT_METRICS.dollarIndexReturn('24h'))).toBeUndefined()
  })
})

/**
 * 分析边界（`asOf`）与快照读取时刻（`snapshot.asOf`）不是同一个钟。
 *
 * 2026-12-07 现场：`dollar-index-*` 与 `gold-price-usd-oz` 在全库 349 份冻结快照里**一行都没有**。
 * 根因是这里原先的判据拿 `snapshot.asOf > asOf` 整份拒绝——`snapshot.asOf` 是**读取那一刻**，
 * 永远晚于分析边界，于是美元与黄金两条腿从来没进过分析，读者看到「共振判不了」。
 *
 * 正确语义：**asOf 之前已经知道的读数**——每条腿取 `observedAt <= asOf` 的那一条；比 asOf 新的
 * 读数一律不用（不许拿未来的数），一条都没有就写缺口。
 */
describe('the analysis boundary, not the read instant', () => {
  it('uses a reading collected before asOf even when the snapshot itself was read later', () => {
    // 采集点 06:10，分析边界 06:16，快照在 06:20 才读——旧判据会整份拒掉，新判据照用 06:10 那条。
    const collectedAt = Date.parse('2026-12-07T06:10:00.000Z')
    const asOf = '2026-12-07T06:16:00.000Z'
    const { facts } = project(
      snapshot([dollarReal({ atMs: collectedAt }), gold({ atMs: collectedAt })], '2026-12-07T06:20:00.000Z'),
      asOf
    )
    expect(metric(facts, MACRO_MARKET_FACT_METRICS.dollarIndexLevel)).toBeDefined()
    expect(metric(facts, MACRO_MARKET_FACT_METRICS.goldPrice)).toBeDefined()
    // observedAt 仍是那条读数自己的采集时刻，不是读取时刻也不是分析边界。
    expect(metric(facts, MACRO_MARKET_FACT_METRICS.dollarIndexLevel)!.observedAt).toBe('2026-12-07T06:10:00.000Z')
  })

  it('never uses a reading newer than the analysis boundary', () => {
    // 采集点晚于分析边界：这条腿在那一刻还不存在，不许拿未来的数顶。
    const asOf = '2026-12-07T06:10:00.000Z'
    const future = Date.parse('2026-12-07T06:20:00.000Z')
    const { facts } = project(
      snapshot([dollarReal({ atMs: future }), gold({ atMs: future })], '2026-12-07T06:21:00.000Z'),
      asOf
    )
    expect(metric(facts, MACRO_MARKET_FACT_METRICS.dollarIndexLevel)).toBeUndefined()
    expect(metric(facts, MACRO_MARKET_FACT_METRICS.goldPrice)).toBeUndefined()
  })

  it('writes a gap, not a fabricated reading, when asOf precedes every collection', () => {
    const asOf = '2026-12-07T05:00:00.000Z'
    const collected = Date.parse('2026-12-07T06:10:00.000Z')
    const { facts, observation, caveats } = project(
      snapshot([dollarReal({ atMs: collected })], '2026-12-07T06:20:00.000Z'),
      asOf
    )
    expect(metric(facts, MACRO_MARKET_FACT_METRICS.dollarIndexLevel)).toBeUndefined()
    // 缺口要写出来（域不可用或空），不能安静地什么都不说。
    expect(['unavailable', 'empty']).toContain(observation.queryState)
    expect(caveats.size).toBeGreaterThan(0)
  })

  it('projects gold window returns, so the weekly call is not left with a price and no move', () => {
    // 2026-12-14 真机（周档 `mi-ar-3dede523`）：模型写「黄金只给了价位 3686.96，没有变化读数」，
    // 于是过去三天的环境凑不出来。窗口收益本来就随读数一起算好了，只有这里把它丢了。
    const { facts } = project(snapshot([dollarReal(), gold()]))
    expect(metric(facts, MACRO_MARKET_FACT_METRICS.goldReturn('24h'))).toMatchObject({ value: 0.4, unit: 'percent' })
    expect(metric(facts, MACRO_MARKET_FACT_METRICS.goldReturn('7d'))).toMatchObject({ value: 0.3, unit: 'percent' })
    // 只给周档要得着的那两档：15m / 1h / 4h 不投影，上下文不为这两档多出事实。
    expect(metric(facts, MACRO_MARKET_FACT_METRICS.goldReturn('1h'))).toBeUndefined()
  })

  it('leaves a gold window out rather than writing zero when the series could not answer it', () => {
    const { facts } = project(snapshot([dollarReal(), gold({ returns: { '24h': 0.4 } })]))
    expect(metric(facts, MACRO_MARKET_FACT_METRICS.goldReturn('24h'))).toBeDefined()
    expect(metric(facts, MACRO_MARKET_FACT_METRICS.goldReturn('7d'))).toBeUndefined()
  })
})
