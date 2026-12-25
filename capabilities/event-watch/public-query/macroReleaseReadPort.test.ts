import { describe, expect, it, vi } from 'vitest'

import { eventWatchReadPorts, configureEventWatchReadPorts } from './eventWatchReadPorts'
import { createMacroReleaseRead } from './macroReleaseReadPort'
import type { MacroReleasePolymarketConsensusState } from '../contracts/macroReleaseReadContracts'
import type { MarketCalendarEvent } from '../contracts/marketCalendarEventContracts'
import type { MarketCalendarPage } from '../contracts/marketCalendarQueryContracts'

const AS_OF = '2026-12-22T00:00:00.000Z'

const event = (overrides: Record<string, unknown> = {}): MarketCalendarEvent => ({
  eventKey: 'ek-default', observationKey: 'obs-default', title: '指标', countryCode: 'US',
  eventType: 'economic-indicator', scheduledAt: '2026-12-23T13:30:00.000Z', timePrecision: 'minute',
  importance: 'high', consensus: null, providerPrevious: null, providerActual: null,
  releaseStatus: 'scheduled', coverage: 'observed-unverified', source: 'macro-calendar-0xrouter-economic-data',
  sourceObservedAt: AS_OF, ...overrides
}) as never

const page = (events: readonly MarketCalendarEvent[]): MarketCalendarPage => ({
  state: 'available', month: '2026-12', locale: 'zh', asOf: AS_OF, events, sources: []
}) as never

const official = (events: readonly Record<string, unknown>[]) => ({
  state: 'available' as const, asOf: AS_OF, events: events as never
})

const reader = (input: Readonly<{
  events?: readonly MarketCalendarEvent[]
  officialEvents?: readonly Record<string, unknown>[]
  officialUnavailable?: boolean
  market?: (input: { metricKey: string; period: string; releaseAt: string; asOf: string }) => Promise<MacroReleasePolymarketConsensusState>
  readMonth?: () => MarketCalendarPage
}>) => createMacroReleaseRead({
  readMonth: input.readMonth ?? (() => page(input.events ?? [])),
  readOfficialMonth: () => input.officialUnavailable === true
    ? { state: 'unavailable', failureCode: 'query-unavailable' } as never
    : input.officialEvents === undefined ? official([]) : official(input.officialEvents),
  ...(input.market === undefined ? {} : { readMarketConsensus: input.market })
})

const key = { from: '2026-12-22T00:00:00.000Z', to: '2026-12-24T00:00:00.000Z', asOf: AS_OF }

describe('丑牛发布级读口（B4a）', () => {
  it('聚合一次发布：主测度、三态事实、资格、分支模板/阈值、原始盘口桶与 publishedAt', async () => {
    const market = vi.fn(async (): Promise<MacroReleasePolymarketConsensusState> => ({
      state: 'ok', value: 3.4, asOf: AS_OF, provenance: 'market-implied', marketVolume: 33213,
      marketUrl: 'https://polymarket.com/event/core-pce-yoy-november-2026',
      buckets: [
        { label: '3.2%', probability: 0.0855, lower: 3.2, upper: 3.2 },
        { label: '3.3%', probability: 0.595, lower: 3.3, upper: 3.3 },
        { label: '3.4%', probability: 0.23, lower: 3.4, upper: 3.4 }
      ]
    }))
    const read = reader({
      events: [
        event({ eventKey: 'ek-core-pce', observationKey: 'obs-core-pce', title: '核心 PCE 年率', eventNameKey: 'US.CORE_PCE.SA.YOY', periodKey: '2026-11', consensus: { displayValue: '3.4%' }, providerPrevious: { displayValue: '3.3%' }, providerActual: { displayValue: '3.4%' }, releaseStatus: 'published' }),
        event({ eventKey: 'ek-pce', observationKey: 'obs-pce', title: 'PCE 年率', eventNameKey: 'US.PCE.SA.YOY', periodKey: '2026-11', consensus: { displayValue: '3.7%' }, providerPrevious: { displayValue: '3.8%' }, providerActual: { displayValue: '3.8%' }, releaseStatus: 'published' })
      ],
      officialEvents: [{
        eventKey: 'US.CORE_PCE.2026-11', releaseGroupKey: 'US.BEA.PCE.2026-11', eventFamily: 'core-pce', titleKey: 'core-pce',
        countryCode: 'US', periodKey: '2026-11', lifecycleState: 'released', publishedAt: '2026-12-23T13:30:00.000Z'
      }],
      market
    })
    const result = await read(key)
    if (result.state !== 'available') throw new Error('should be available')
    expect(result.releases).toHaveLength(1)
    const row = result.releases[0]!
    expect(row).toMatchObject({
      releaseKey: 'us-pce|2026-11', isFomc: false, scheduledAt: '2026-12-23T13:30:00.000Z',
      eligibility: { eligible: true, rule: 'event-watch:us-tier1-12-codes-or-fomc' },
      branchTemplate: [
        { match: 'above', tone: 'high' }, { match: 'inline', tone: 'mid' }, { match: 'below', tone: 'low' }
      ],
      threshold: { kind: 'pp', value: 0.2 },
      publishedAt: { state: 'present', value: '2026-12-23T13:30:00.000Z', origin: 'source' }
    })
    expect(row.primaryMeasure).toMatchObject({
      eventNameKey: 'US.CORE_PCE.SA.YOY',
      actual: { state: 'present', value: '3.4%', origin: 'source' },
      consensus: { state: 'present', value: '3.4%', origin: 'source' },
      previous: { state: 'present', value: '3.3%', origin: 'source' },
      consensusKind: 'vendor'
    })
    expect(row.primaryMeasure.surprise?.direction).toBe('inline')
    expect(row.measures).toHaveLength(2)
    expect(row.primaryMeasure.polymarketConsensus).toMatchObject({
      state: 'ok', value: 3.4,
      buckets: [
        { label: '3.2%', probability: 0.0855 }, { label: '3.3%', probability: 0.595 }, { label: '3.4%', probability: 0.23 }
      ]
    })
    expect(row.polymarketConsensus).toEqual(row.primaryMeasure.polymarketConsensus)
    // 只有四概念有盘口：这一组里只有核心 PCE 年率；PCE 年率（整体）不触发请求。
    expect(market).toHaveBeenCalledTimes(1)
  })

  it('FOMC 一场聚合成一行：只用带时刻的行，绝不把会期日的 00:00Z 当发布时刻', async () => {
    const fomcDate = '2026-12-09'
    const read = reader({
      events: [
        event({ eventKey: 'ek-fomc', observationKey: 'obs-fomc', title: '美联储议息会议', eventType: 'central-bank-activity', eventNameKey: `US.FOMC.${fomcDate}`, scheduledAt: `${fomcDate}T00:00:00.000Z`, timePrecision: 'date', releaseStatus: 'missing', importance: 'high' }),
        event({ eventKey: 'ek-funds', observationKey: 'obs-funds', title: '联邦基金基准利率', eventNameKey: 'US.FEDERAL_FUNDS_BENCHMARK.NONE.RATE', periodKey: '2026-11', scheduledAt: '2026-12-09T19:00:00.000Z', providerPrevious: { displayValue: '3.75% - 4.00%' }, consensus: { displayValue: '4.00% - 4.25%' }, providerActual: { displayValue: '4.00% - 4.25%' }, releaseStatus: 'published' }),
        event({ eventKey: 'ek-stmt', observationKey: 'obs-stmt', title: '政策声明', eventType: 'central-bank-activity', eventNameKey: 'evt.monetary-policy-statement', scheduledAt: '2026-12-09T19:00:00.000Z', releaseStatus: 'missing' }),
        event({ eventKey: 'ek-press', observationKey: 'obs-press', title: '新闻发布会', eventType: 'central-bank-activity', eventNameKey: 'evt.monetary-policy-press-conference', scheduledAt: '2026-12-09T19:30:00.000Z', releaseStatus: 'missing' })
      ],
      officialEvents: [{ eventKey: `US.FOMC.${fomcDate}`, periodKey: fomcDate, lifecycleState: 'released', publishedAt: '2026-12-09T19:00:00.000Z' }]
    })
    const result = await read({ from: '2026-12-08T00:00:00.000Z', to: '2026-12-10T00:00:00.000Z', asOf: '2026-12-10T00:00:00.000Z' })
    if (result.state !== 'available') throw new Error('should be available')
    expect(result.releases).toHaveLength(1)
    const row = result.releases[0]!
    expect(row).toMatchObject({
      releaseKey: `us-fomc-decision|${fomcDate}`, isFomc: true, scheduledAt: '2026-12-09T19:00:00.000Z',
      timePrecision: 'minute', title: '美联储议息会议',
      eligibility: { eligible: true, rule: 'event-watch:us-tier1-12-codes-or-fomc' },
      branchTemplate: [
        { match: 'hike-50-plus', tone: 'high' }, { match: 'hike-25', tone: 'high' },
        { match: 'hold', tone: 'mid' }, { match: 'cut', tone: 'low' }
      ],
      threshold: null, polymarketConsensus: { state: 'not-applicable' },
      publishedAt: { state: 'present', value: '2026-12-09T19:00:00.000Z', origin: 'source' }
    })
    expect(row.fomcDecision).toMatchObject({
      state: 'present', steps: 1, bucket: 'hike-25',
      previous: { lowerPercent: 3.75, upperPercent: 4 }, actual: { lowerPercent: 4, upperPercent: 4.25 }
    })
    expect(row.primaryMeasure.eventNameKey).toBe('US.FEDERAL_FUNDS_BENCHMARK.NONE.RATE')
  })

  it('只有官方日期行的未来 FOMC 场次：仍然一场一行，但没有 scheduledAt、不造 00:00Z', async () => {
    const read = reader({
      events: [event({ eventKey: 'ek-fomc-2027', observationKey: 'obs-fomc-2027', title: '美联储议息会议', eventType: 'central-bank-activity', eventNameKey: 'US.FOMC.2027-01-27', scheduledAt: '2027-01-27T00:00:00.000Z', timePrecision: 'date', releaseStatus: 'scheduled', importance: 'high' })]
    })
    const result = await read({ from: '2027-01-26T00:00:00.000Z', to: '2027-01-28T00:00:00.000Z', asOf: AS_OF })
    if (result.state !== 'available') throw new Error('should be available')
    expect(result.releases).toHaveLength(1)
    const row = result.releases[0]!
    expect(row).toMatchObject({ releaseKey: 'us-fomc-decision|2027-01-27', isFomc: true, scheduledDate: '2027-01-27', timePrecision: 'date', fomcDecision: { state: 'missing' } })
    expect(row).not.toHaveProperty('scheduledAt')
    expect(row.branchTemplate).toHaveLength(4)
  })

  it('GDP 终值与零售销售：读得到但不是一级资格 —— 不进轮播/预案，模板与阈值都不给', async () => {
    const read = reader({
      events: [
        event({ eventKey: 'ek-gdp', observationKey: 'obs-gdp', title: 'GDP 年化季率终值', eventNameKey: 'US.GDP.SA.ANNUALIZED_QOQ', periodKey: '2026-Q3', scheduledAt: '2026-12-23T13:30:00.000Z' }),
        event({ eventKey: 'ek-retail', observationKey: 'obs-retail', title: '零售销售月率', eventNameKey: 'US.RETAIL_SALES.SA.MOM', periodKey: '2026-11', scheduledAt: '2026-12-29T13:30:00.000Z' })
      ]
    })
    const result = await read({ from: '2026-12-22T00:00:00.000Z', to: '2026-12-30T00:00:00.000Z', asOf: AS_OF })
    if (result.state !== 'available') throw new Error('should be available')
    expect(result.releases.map((row) => row.releaseKey)).toEqual(['us-gdp|2026-Q3', 'us-retail-sales|2026-11'])
    for (const row of result.releases) {
      expect(row.eligibility.eligible).toBe(false)
      expect(row.branchTemplate).toEqual([])
      expect(row.threshold).toBeNull()
    }
  })

  it('三态不合并：补值中是拿不到、排期中是确实没有；无对照不出模板', async () => {
    const read = reader({
      events: [
        event({ eventKey: 'ek-cpi', observationKey: 'obs-cpi', title: 'CPI 年率', eventNameKey: 'US.CPI.NSA.YOY', periodKey: '2026-11', consensus: { displayValue: '3.7%' }, releaseStatus: 'backfilling' }),
        event({ eventKey: 'ek-core-cpi', observationKey: 'obs-core-cpi', title: '核心 CPI 年率', eventNameKey: 'US.CORE_CPI.NSA.YOY', periodKey: '2026-11', releaseStatus: 'scheduled' })
      ],
      market: async () => ({ state: 'unavailable', reason: 'no-market' })
    })
    const result = await read(key)
    if (result.state !== 'available') throw new Error('should be available')
    const row = result.releases.find((item) => item.releaseKey === 'us-cpi|2026-11')!
    expect(row.primaryMeasure.actual).toEqual({ state: 'unavailable', reason: 'source-value-pending' })
    expect(row.primaryMeasure.consensus).toEqual({ state: 'present', value: '3.7%', origin: 'source', observedAt: AS_OF })
    expect(row.primaryMeasure.surprise).toBeNull()
    expect(row.primaryMeasure.consensusKind).toBe('vendor')
    expect(row.branchTemplate).toHaveLength(3)
    const core = row.measures.find((measure) => measure.eventNameKey === 'US.CORE_CPI.NSA.YOY')!
    expect(core.actual).toEqual({ state: 'missing' })
    expect(core.consensus).toEqual({ state: 'missing' })
    expect(core.consensusKind).toBe('none')
    expect(core.polymarketConsensus).toEqual({ state: 'unavailable', reason: 'no-market' })
  })

  it('辰龙事件交易 scope：只纳入重点二级并回传 tier=2，缺省调用与其它二级保持原样', async () => {
    const read = reader({
      events: [
        event({
          eventKey: 'ek-ism-services', observationKey: 'obs-ism-services', title: 'ISM 服务业 PMI',
          eventNameKey: 'US.ISM_SERVICES.SA.LEVEL', periodKey: '2026-11',
          scheduledAt: '2026-12-23T15:00:00.000Z', consensus: { displayValue: '54.5' },
          providerPrevious: { displayValue: '54.5' }, providerActual: { displayValue: '55.8' }, releaseStatus: 'published'
        }),
        event({
          eventKey: 'ek-retail', observationKey: 'obs-retail', title: '零售销售月率',
          eventNameKey: 'US.RETAIL_SALES.SA.MOM', periodKey: '2026-11',
          scheduledAt: '2026-12-23T13:30:00.000Z', consensus: { displayValue: '0.2%' },
          providerPrevious: { displayValue: '0.8%' }, providerActual: { displayValue: '0.2%' }, releaseStatus: 'published'
        }),
        event({
          eventKey: 'ek-claims', observationKey: 'obs-claims', title: '初请失业金',
          eventNameKey: 'US.JOBLESS_CLAIMS_INITIAL.SA.COUNT', periodKey: '2026-12-19',
          scheduledAt: '2026-12-23T13:30:00.000Z', releaseStatus: 'scheduled'
        })
      ]
    })
    const base = await read(key)
    if (base.state !== 'available') throw new Error('should be available')
    expect(base.releases.every((row) => row.eligibility.eligible === false)).toBe(true)

    const scoped = await read({ ...key, scope: 'event-trade' })
    if (scoped.state !== 'available') throw new Error('should be available')
    const ism = scoped.releases.find((row) => row.releaseKey === 'us-ism-services|2026-11')!
    expect(ism.eligibility).toEqual({
      eligible: true,
      rule: 'event-watch:us-tier1-12-codes-or-fomc-or-event-trade-tier2',
      tier: 2
    })
    expect(ism.branchTemplate.map((entry) => entry.match)).toEqual(['above', 'inline', 'below'])
    expect(ism.threshold).toEqual({ kind: 'relative-percent', value: 5 })
    const retail = scoped.releases.find((row) => row.releaseKey === 'us-retail-sales|2026-11')!
    expect(retail.eligibility.eligible).toBe(true)
    expect(retail.eligibility.tier).toBe(2)
    // 初请仍是二级但不在重点表里：即使 event-trade scope 也不合格。
    const claims = scoped.releases.find((row) => row.releaseKey === 'us-jobless-claims|2026-12-19')!
    expect(claims.eligibility.eligible).toBe(false)
    expect(claims.eligibility).not.toHaveProperty('tier')
  })

  it('盘口替代对照：缺 vendor 共识、有四概念盘口时 consensusKind=market 且分支模板照常出', async () => {
    const read = reader({
      events: [event({ eventKey: 'ek-core-pce', observationKey: 'obs-core-pce', title: '核心 PCE 年率', eventNameKey: 'US.CORE_PCE.SA.YOY', periodKey: '2026-11' })],
      market: async () => ({
        state: 'ok', value: 3.3, asOf: AS_OF, provenance: 'market-implied', marketVolume: 100,
        marketUrl: 'https://polymarket.com/event/core-pce-yoy-november-2026',
        buckets: [{ label: '3.3%', probability: 0.96 }]
      })
    })
    const result = await read(key)
    if (result.state !== 'available') throw new Error('should be available')
    const row = result.releases[0]!
    expect(row.primaryMeasure.consensus).toEqual({ state: 'missing' })
    expect(row.primaryMeasure.consensusKind).toBe('market')
    expect(row.branchTemplate.map((entry) => entry.match)).toEqual(['above', 'inline', 'below'])
    expect(row.threshold).toEqual({ kind: 'pp', value: 0.2 })
  })

  it('官方日历未接与盘口未接：publishedAt / polymarketConsensus 写 unavailable，不造数', async () => {
    const read = createMacroReleaseRead({
      readMonth: () => page([event({ eventKey: 'ek-core-pce', observationKey: 'obs-core-pce', title: '核心 PCE 年率', eventNameKey: 'US.CORE_PCE.SA.YOY', periodKey: '2026-11' })])
    })
    const result = await read(key)
    if (result.state !== 'available') throw new Error('should be available')
    const row = result.releases[0]!
    expect(row.publishedAt).toEqual({ state: 'unavailable', reason: 'not-wired' })
    expect(row.polymarketConsensus).toEqual({ state: 'unavailable', reason: 'not-wired' })
  })

  it('月读失败是整口 unavailable；官方读失败只让 publishedAt 变成 unavailable', async () => {
    const failedMonth = reader({ readMonth: () => ({ state: 'unavailable', failureCode: 'query-unavailable' }) as never })
    await expect(failedMonth(key)).resolves.toEqual({ state: 'unavailable', failureCode: 'query-unavailable' })

    const failedOfficial = reader({
      events: [event({ eventKey: 'ek-core-pce', observationKey: 'obs-core-pce', title: '核心 PCE 年率', eventNameKey: 'US.CORE_PCE.SA.YOY', periodKey: '2026-11', releaseStatus: 'published' })],
      officialUnavailable: true
    })
    const result = await failedOfficial(key)
    if (result.state !== 'available') throw new Error('should be available')
    expect(result.releases[0]!.publishedAt).toEqual({ state: 'unavailable', reason: 'calendar-unavailable' })
  })

  it('查询窗口按发布时刻过滤；盘口已发布后不再取（after-release），不联网', async () => {
    const market = vi.fn(async (): Promise<MacroReleasePolymarketConsensusState> => ({ state: 'unavailable', reason: 'no-market' }))
    const read = reader({
      events: [
        event({ eventKey: 'ek-core-pce', observationKey: 'obs-core-pce', title: '核心 PCE 年率', eventNameKey: 'US.CORE_PCE.SA.YOY', periodKey: '2026-10', scheduledAt: '2026-11-25T13:30:00.000Z', releaseStatus: 'published' }),
        event({ eventKey: 'ek-pce', observationKey: 'obs-pce', title: 'PCE 年率', eventNameKey: 'US.PCE.SA.YOY', periodKey: '2026-10', scheduledAt: '2026-12-25T13:30:00.000Z' })
      ],
      market
    })
    const result = await read({ from: '2026-11-01T00:00:00.000Z', to: '2026-11-30T00:00:00.000Z', asOf: '2026-11-26T00:00:00.000Z' })
    if (result.state !== 'available') throw new Error('should be available')
    expect(result.releases).toHaveLength(1)
    expect(result.releases[0]!.releaseKey).toBe('us-pce|2026-10')
    // 已发布后再读盘口：after-release，不调用注入的盘口 reader。
    expect(result.releases[0]!.primaryMeasure.polymarketConsensus).toEqual({ state: 'unavailable', reason: 'after-release' })
    expect(market).not.toHaveBeenCalled()
  })

  it('读口未绑定回 unavailable；输入非法回 input-invalid', async () => {
    configureEventWatchReadPorts(undefined)
    await expect(eventWatchReadPorts.queryMacroReleases(key)).resolves.toEqual({ state: 'unavailable', failureCode: 'query-unavailable' })
    const read = reader({ events: [] })
    await expect(read({ from: 'not-a-date', to: '2026-12-24T00:00:00.000Z', asOf: AS_OF }))
      .resolves.toEqual({ state: 'unavailable', failureCode: 'input-invalid' })
    await expect(read({ from: '2026-12-24T00:00:00.000Z', to: '2026-12-22T00:00:00.000Z', asOf: AS_OF }))
      .resolves.toEqual({ state: 'unavailable', failureCode: 'input-invalid' })
  })
})
