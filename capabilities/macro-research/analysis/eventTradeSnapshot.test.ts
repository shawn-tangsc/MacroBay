import { describe, expect, it } from 'vitest'

import type { CrossAssetRange, CrossAssetSnapshot } from '@capabilities/market-watch/browser'
import type { MacroReleaseReadResult, MacroReleaseRow } from '@capabilities/event-watch/browser'
import type { EventHandoffRecord } from '@capabilities/intelligence/browser'

import { EVENT_TRADE_SNAPSHOT_FACT_METRICS } from './eventTradeOutput'
import { eventTradeProfiles } from './eventTradeProfiles'
import {
  buildEventTradeSnapshotAddition,
  EVENT_TRADE_SNAPSHOT_CAVEATS,
  EVENT_TRADE_SNAPSHOT_METRICS
} from './eventTradeSnapshot'

const asOf = '2026-12-23T21:30:00.000Z'
const profile = (kind: 'plan' | 'conclusion' | 'review') => eventTradeProfiles.find(entry => entry.kind === kind)!

const handoff = (): EventHandoffRecord => ({
  handoffId: 'h-1',
  handoffKind: 'event',
  eventKey: 'monkey:h-1',
  title: '英伟达 CEO 变动',
  subject: 'NVDA',
  firstSeenAt: '2026-12-23T21:20:00.000Z',
  dataCutoff: '2026-12-23T21:29:00.000Z',
  updatedAt: '2026-12-23T21:29:30.000Z',
  revision: 1,
  createdAt: '2026-12-23T21:20:00.000Z',
  affectedInstruments: [
    { symbol: 'BTC', kind: 'crypto' },
    { symbol: 'NVDA', kind: 'equity' },
    { symbol: 'SOL', kind: 'crypto' }
  ],
  deliveries: { reader: 'delivered', yishe: 'not-delivered', chenlong: 'handoff' },
  messageId: 'm-1',
  type: 'personnel',
  confirmation: 'official',
  confirmedAt: '2026-12-23T21:25:00.000Z',
  magnitude: 'high',
  sensitivity: 'high',
  handoffDecision: 'handoff',
  fact: '公司公告确认人事变动',
  interpretationSummary: '申猴判读摘要',
  sources: [{ name: '公司公告' }],
  gaps: []
} as unknown as EventHandoffRecord)

const releaseRow = (): MacroReleaseRow => ({
  releaseKey: 'us-cpi|2026-11',
  title: '美国 · 11 月 CPI 年率',
  countryCode: 'US',
  importance: 'high',
  isFomc: false,
  scheduledAt: '2026-12-24T13:30:00.000Z',
  scheduledDate: '2026-12-24',
  timePrecision: 'minute',
  publishedAt: { state: 'present', value: '2026-12-24T13:30:05.000Z', origin: 'source' },
  eligibility: { eligible: true, rule: 'event-watch:us-tier1-12-codes-or-fomc' },
  primaryMeasure: {
    observationKey: 'obs-1', title: 'CPI 年率', actual: { state: 'present', value: '2.9%' },
    consensus: { state: 'present', value: '3.0%' }, previous: { state: 'present', value: '3.1%' },
    consensusKind: 'vendor', surprise: null, polymarketConsensus: { state: 'not-applicable' }
  },
  measures: [],
  branchTemplate: [
    { match: 'above', tone: 'high' },
    { match: 'inline', tone: 'mid' },
    { match: 'below', tone: 'low' }
  ],
  threshold: { kind: 'pp', value: 0.2 },
  polymarketConsensus: { state: 'not-applicable' },
  releaseStatus: 'published',
  coverage: 'available',
  sourceFeedId: 'fred-cpi',
  sourceObservedAt: asOf,
  asOf
} as unknown as MacroReleaseRow)

const crossAsset = (range: CrossAssetRange): CrossAssetSnapshot => ({
  schemaVersion: 1, mode: 'current', servedAt: asOf, asOf, range,
  analysisEnd: asOf, windowStart: asOf,
  historyCoverage: {} as never,
  curves: {} as never,
  extremes: {
    index: { high: 100, low: 90, anchor: 95 },
    btc: { high: 92400, low: 86940, anchor: 90000 },
    eth: { high: 3240, low: 3016, anchor: 3100 }
  },
  closedReturns: {
    index: {} as never, btc: {} as never, eth: {} as never
  },
  correlations: {} as never,
  relativeReturns: {} as never,
  indexSource: 'real',
  lastClosed: {
    index: null,
    btc: { at: asOf, close: '90000' },
    eth: { at: asOf, close: '3100' }
  }
} as unknown as CrossAssetSnapshot)

const sources = (overrides: Readonly<Record<string, unknown>> = {}) => ({
  queryCrossAssetSnapshot: async (input: Readonly<{ range: CrossAssetRange }>) => crossAsset(input.range),
  queryUsEquityQuote: async () => ({ quote: { price: 128.42 }, session: 'regular' }) as never,
  ...overrides
})

describe('event-trade snapshot addition', () => {
  it('claims only pool-internal affected instruments from a monkey handoff and freezes event facts', async () => {
    const addition = await buildEventTradeSnapshotAddition({
      profile: profile('conclusion'), triggerEventKey: 'monkey:h-1', asOf,
      sources: sources({ queryMonkeyHandoffEvents: async () => ({ items: [handoff()] }) })
    })
    const eligible = addition.facts.filter(entry => entry.metric === EVENT_TRADE_SNAPSHOT_FACT_METRICS.eligibleInstrument).map(entry => entry.subject)
    expect(eligible.sort()).toEqual(['NVDA', 'btc'])
    const title = addition.facts.find(entry => entry.metric === EVENT_TRADE_SNAPSHOT_METRICS.eventTitle)
    expect(title?.value).toBe('英伟达 CEO 变动')
    expect(addition.facts.find(entry => entry.metric === EVENT_TRADE_SNAPSHOT_METRICS.eventInterpretation)?.subject).toBe('申猴判读')
    expect(addition.facts.find(entry => entry.metric === EVENT_TRADE_SNAPSHOT_METRICS.eventConfirmation)?.value).toBe('official')
    expect(addition.evidenceRefs.some(ref => ref.evidenceRefId === 'event-trade-handoff:h-1')).toBe(true)
    expect(addition.facts.some(entry => entry.metric === EVENT_TRADE_SNAPSHOT_FACT_METRICS.branchTemplate)).toBe(false)
  })

  it('reads the release branch template and facts from event-watch, with pool instruments and price levels', async () => {
    const addition = await buildEventTradeSnapshotAddition({
      profile: profile('plan'), triggerEventKey: 'bull:us-cpi|2026-11', asOf,
      sources: sources({
        queryMacroReleases: async (): Promise<MacroReleaseReadResult> => ({ state: 'available', asOf, from: asOf, to: asOf, releases: [releaseRow()] })
      })
    })
    const template = addition.facts
      .filter(entry => entry.metric === EVENT_TRADE_SNAPSHOT_FACT_METRICS.branchTemplate)
      .map(entry => [entry.subject, entry.value].join('='))
    expect(template).toEqual(['above=high', 'inline=mid', 'below=low'])
    const eligible = addition.facts.filter(entry => entry.metric === EVENT_TRADE_SNAPSHOT_FACT_METRICS.eligibleInstrument).map(entry => entry.subject)
    expect(eligible).toContain('btc')
    expect(eligible).toContain('eth')
    expect(eligible).toContain('NVDA')
    const levels = addition.facts.filter(entry => entry.metric === EVENT_TRADE_SNAPSHOT_FACT_METRICS.level).map(entry => entry.subject)
    expect(levels).toContain('btc:start-price')
    expect(levels).toContain('btc:24h-high')
    expect(levels).toContain('eth:7d-low')
    expect(levels).toContain('NVDA:start-price')
    expect(addition.facts.find(entry => entry.metric === EVENT_TRADE_SNAPSHOT_METRICS.actual)?.value).toBe('2.9%')
    expect(addition.facts.find(entry => entry.metric === EVENT_TRADE_SNAPSHOT_METRICS.threshold)?.value).toBe('pp:0.2')
  })

  it('records named caveats instead of inventing data when the event key or read port is missing', async () => {
    const noKey = await buildEventTradeSnapshotAddition({ profile: profile('conclusion'), triggerEventKey: null, asOf, sources: sources() })
    expect(noKey.caveats).toContain(EVENT_TRADE_SNAPSHOT_CAVEATS.eventKeyMissing)
    const noPort = await buildEventTradeSnapshotAddition({ profile: profile('plan'), triggerEventKey: 'bull:us-cpi|2026-11', asOf, sources: sources() })
    expect(noPort.caveats).toContain(EVENT_TRADE_SNAPSHOT_CAVEATS.releaseUnavailable)
    expect(noPort.facts.some(entry => entry.metric === EVENT_TRADE_SNAPSHOT_FACT_METRICS.branchTemplate)).toBe(false)
    const notFound = await buildEventTradeSnapshotAddition({
      profile: profile('conclusion'), triggerEventKey: 'monkey:h-2', asOf,
      sources: sources({ queryMonkeyHandoffEvents: async () => ({ items: [handoff()] }) })
    })
    expect(notFound.caveats).toContain(EVENT_TRADE_SNAPSHOT_CAVEATS.handoffMissing)
  })

  it('review profile does not add price levels (deterministic outcome is frozen elsewhere)', async () => {
    const addition = await buildEventTradeSnapshotAddition({
      profile: profile('review'), triggerEventKey: 'monkey:h-1', asOf,
      sources: sources({ queryMonkeyHandoffEvents: async () => ({ items: [handoff()] }) })
    })
    expect(addition.facts.some(entry => entry.metric === EVENT_TRADE_SNAPSHOT_FACT_METRICS.level)).toBe(false)
  })

  it('plan 档的发布行查询窗覆盖 60 天提前量（日期型远日期事件也能拿到分支模板）；conclusion 维持原窗', async () => {
    const farAsOf = '2026-12-24T00:00:00.000Z'
    const farRow = {
      ...releaseRow(),
      releaseKey: 'us-fomc-decision|2027-01-27',
      title: '美国 · FOMC 利率决议',
      isFomc: true,
      scheduledAt: undefined,
      scheduledDate: '2027-01-27',
      timePrecision: 'date'
    } as unknown as MacroReleaseRow
    let seenTo = ''
    const farSources = sources({
      queryMacroReleases: async (query: Readonly<{ from: string; to: string; asOf: string }>): Promise<MacroReleaseReadResult> => {
        seenTo = query.to
        const inWindow = Date.parse(query.to) >= Date.parse('2027-01-27T00:00:00.000Z')
        return { state: 'available', asOf: query.asOf, from: query.from, to: query.to, releases: inWindow ? [farRow] : [] }
      }
    })
    const plan = await buildEventTradeSnapshotAddition({
      profile: profile('plan'), triggerEventKey: 'bull:us-fomc-decision|2027-01-27', asOf: farAsOf, sources: farSources
    })
    expect(Date.parse(seenTo) - Date.parse(farAsOf)).toBeGreaterThanOrEqual(60 * 86_400_000)
    expect(plan.facts.filter(entry => entry.metric === EVENT_TRADE_SNAPSHOT_FACT_METRICS.branchTemplate)).toHaveLength(3)
    const conclusion = await buildEventTradeSnapshotAddition({
      profile: profile('conclusion'), triggerEventKey: 'bull:us-fomc-decision|2027-01-27', asOf: farAsOf, sources: farSources
    })
    expect(conclusion.caveats).toContain(EVENT_TRADE_SNAPSHOT_CAVEATS.releaseMissing)
    expect(conclusion.facts.some(entry => entry.metric === EVENT_TRADE_SNAPSHOT_FACT_METRICS.branchTemplate)).toBe(false)
  })

  it('结构日事件冻结相位窗口、影响面与三条影响情景模板；可交易标的只给美股池', async () => {
    const structureAsOf = '2026-12-17T21:00:00.000Z'
    const addition = await buildEventTradeSnapshotAddition({
      profile: profile('plan'),
      triggerEventKey: 'structure:market.quad-witching:2026-12-18:execution',
      asOf: structureAsOf,
      sources: sources()
    })
    expect(addition.facts.find(entry => entry.metric === EVENT_TRADE_SNAPSHOT_METRICS.eventTitle)?.value).toBe('四巫日 · 执行')
    expect(addition.facts.find(entry => entry.metric === EVENT_TRADE_SNAPSHOT_METRICS.structurePhase)?.value).toBe('execution')
    const impact = String(addition.facts.find(entry => entry.metric === EVENT_TRADE_SNAPSHOT_METRICS.structureImpact)?.value)
    expect(impact).toContain('执行价、滑点和尾盘成交')
    expect(impact).not.toContain('方向中性')
    expect(addition.facts.filter(entry => entry.metric === EVENT_TRADE_SNAPSHOT_FACT_METRICS.branchTemplate).map(entry => entry.subject))
      .toEqual(['vol-up', 'normal', 'liq-stress'])
    const eligible = addition.facts.filter(entry => entry.metric === EVENT_TRADE_SNAPSHOT_FACT_METRICS.eligibleInstrument).map(entry => entry.subject)
    expect(eligible).toContain('QQQ')
    expect(eligible).toContain('SPY')
    expect(eligible).not.toContain('btc')
    expect(eligible).not.toContain('eth')
    expect(addition.evidenceRefs.some(ref => ref.evidenceRefId === 'event-trade-structure:structure:market.quad-witching:2026-12-18:execution')).toBe(true)
  })
})
