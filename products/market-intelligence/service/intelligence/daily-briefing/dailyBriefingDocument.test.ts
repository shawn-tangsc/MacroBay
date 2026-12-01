import { describe, expect, it } from 'vitest'

import type { CrossAssetSnapshot } from '../../../contracts/crossAssetObservationContracts'
import type {
  CapitalConditionsSnapshotResult,
  FearGreedSnapshotResult,
  FundingRateHistoryResult
} from '../../../contracts/intelligenceQueryContracts'
import type { AnalysisSummary, Prediction } from '../../../contracts/marketAnalysisContracts'
import type { MacroMarketSnapshotView } from '../../../contracts/macro/macroMarketSnapshotContracts'
import type { MacroRatesSnapshotView } from '../../../contracts/macro/macroRatesSnapshotContracts'
import type { NewsSentimentItemView } from '../news-sentiment/newsSentimentQuery'
import { dailyBriefingPolicy } from '../../../contracts/dailyBriefing'
import { buildDailyBriefingDocument, scoreBriefingNextRelevance, selectMacroFloorItem } from './dailyBriefingDocument'
import { briefingMacroCategoryVisible } from './dailyBriefingDocumentMacro'
import { selectMacroAnalysisCandidates } from './dailyBriefingDocumentMacro'
import type { DailyBriefingFactPacket } from './dailyBriefingFactPacket'

const asOf = '2026-10-30T00:30:00.000Z'
const windowStart = '2026-10-29T00:30:00.000Z'

const fearGreed: FearGreedSnapshotResult = {
  state: 'available', asOf, score: 48, bucket: 'fear', observedAt: '2026-10-30T00:00:00.000Z'
}
const funding: FundingRateHistoryResult = {
  state: 'available', asOf,
  btc: [
    { observedAt: '2026-10-29T08:00:00.000Z', ratePercent: 0.007945 },
    { observedAt: '2026-10-30T00:00:00.000Z', ratePercent: 0.008696 }
  ],
  eth: [
    { observedAt: '2026-10-29T08:00:00.000Z', ratePercent: 0.004911 },
    { observedAt: '2026-10-30T00:00:00.000Z', ratePercent: 0.005932 }
  ]
}
const capital: CapitalConditionsSnapshotResult = {
  state: 'available', asOf,
  etf: {
    state: 'available', schemaVersion: 1, sourceId: '0xrouter', windowEnd: '2026-10-29', verifiedAt: asOf,
    btc: { asset: 'BTC', rows: [{ tradingDate: '2026-10-29', netFlowUsd: 110_300_000, observedAt: '2026-10-29T00:00:00.000Z' }] },
    eth: { asset: 'ETH', rows: [{ tradingDate: '2026-10-29', netFlowUsd: -88_600_000, observedAt: '2026-10-29T00:00:00.000Z' }] }
  },
  coreStablecoins: {
    observedAt: '2026-10-30T00:12:00.000Z', verifiedAt: asOf,
    currentUsd: 253_033_903_673.4, change1dUsd: -843_904_300.6, change1dPercent: -0.3324,
    change7dUsd: -2_075_176_969.6, change7dPercent: -0.8134,
    change30dUsd: -5_877_104_441.1, change30dPercent: -2.2699
  },
  conclusion: 'partial'
}

const newsItem = (overrides: Partial<NewsSentimentItemView>): NewsSentimentItemView => ({
  itemId: 'item', title: 'Title', sourceId: 'coindesk-rss', sourceName: 'CoinDesk RSS',
  publishedAt: '2026-10-30T00:00:00.000Z', scoredAt: '2026-10-30T00:05:00.000Z',
  polarity: 'bearish', strength: 3, confidence: 78, symbols: ['BTC'], reasonCode: 'news.exploit.v1',
  engine: 'rules', caveats: [], ...overrides
})

const summary: AnalysisSummary = {
  id: 'mi-as-1', schemaVersion: 1, analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 1,
  conclusion: {
    direction: 'bearish',
    summary: '稳定币持续收缩、ETF 赎回带走买盘。',
    change: '本轮没有新的可比变化。',
    causalChain: '资金流出 → 买盘变薄 → 价格承压。',
    conditions: ['稳定币继续收缩', 'ETF 没有持续净流入'],
    macro: null,
    evidenceStrength: '资金面证据强于价格证据。',
    dataGaps: ['没有预期值', '没有跨资产传导']
  },
  knownFacts: [], transmissionHypotheses: [], marketReaction: [],
  supportingEvidence: [], counterEvidence: [
    { statement: 'BTC ETF 净流入 1.1 亿美元。', evidenceRefId: 'ev-2' },
    { statement: '恐惧贪婪指数为 48。', evidenceRefId: 'ev-3' }
  ],
  scenarios: [], directions: [
    { horizon: 'short', direction: 'bearish', rationale: '资金面仍为净流出。', confidence: 'low', evidenceRefIds: ['ev-1'] },
    { horizon: 'medium', direction: 'bearish', rationale: 'ETF 资金流印证。', confidence: 'medium', evidenceRefIds: ['ev-2'] },
    { horizon: 'long', direction: 'bearish', rationale: '实际利率仍高。', confidence: 'medium', evidenceRefIds: ['ev-3'] }
  ],
  nextCatalysts: [], dataCaveats: ['资金费率跨交易所不可比。'],
  evidenceRefs: ['ev-1', 'ev-2', 'ev-3'], createdAt: '2026-10-30T00:00:00.000Z'
}

const predictions: readonly Prediction[] = [{
  id: 'mi-pr-1', schemaVersion: 1, summaryId: 'mi-as-1', asset: 'BTC',
  horizonStart: '2026-10-30T00:00:00.000Z', horizonEnd: '2026-10-31T00:00:00.000Z',
  baseCase: 'BTC leans lower.', conditions: ['ETFs do not turn'], invalidation: '稳定币转正，且 BTC ETF 连续两天净流入。',
  nextCatalyst: null, status: 'pending', verificationDueAt: '2026-10-31T00:00:00.000Z', createdAt: '2026-10-30T00:00:00.000Z'
}]

const packet = (overrides: Partial<DailyBriefingFactPacket> = {}): DailyBriefingFactPacket => ({
  asOf, windowStart, windowEnd: asOf, windowHours: 24, locale: 'zh-CN', timeZone: 'Asia/Shanghai',
  conclusion: { summary, predictions, occurredAt: '2026-10-30T00:00:00.000Z', evidenceRefs: [
    { evidenceRefId: 'ev-2', sourceId: 'etf', sourceLabel: 'ETF flows', itemId: null, occurredAt: null, publishedAt: '2026-10-28T00:00:00.000Z', detectedAt: null, computedAt: null, visibleAt: '2026-10-28T00:00:00.000Z', excerptHash: 'h2' },
    { evidenceRefId: 'ev-3', sourceId: 'fg', sourceLabel: 'Fear & Greed', itemId: null, occurredAt: null, publishedAt: '2026-10-30T00:00:00.000Z', detectedAt: null, computedAt: null, visibleAt: '2026-10-30T00:00:00.000Z', excerptHash: 'h3' }
  ] },
  news: {
    state: 'available',
    items: [
      newsItem({ itemId: 'n1', title: 'JPMorgan says AI labels no longer win lenders', strength: 3, confidence: 78 }),
      newsItem({ itemId: 'n2', title: 'Ripple wins trust bank approval', polarity: 'bullish', strength: 3, confidence: 85, publishedAt: '2026-10-29T23:00:00.000Z' }),
      newsItem({ itemId: 'n3', title: 'Routine notice', polarity: 'neutral', strength: 1, confidence: 90 })
    ]
  },
  calendar: {
    state: 'available',
    events: [
      {
        eventKey: 'US.CPI', title: 'CPI', scheduledAt: '2026-10-29T12:30:00.000Z', importance: 'high',
        lifecycleState: 'released', category: 'economic-indicator', actual: '3.4%', previous: '3.1%', consensus: '3.2%',
        surprise: { direction: 'beat', value: 0.2, unit: 'pp' }
      },
      {
        eventKey: 'US.FOMC', title: 'FOMC', scheduledAt: '2026-11-02T18:00:00.000Z', importance: 'high',
        lifecycleState: 'scheduled', category: 'central-bank-activity', surprise: { direction: 'consensus-unavailable' }
      }
    ]
  },
  readings: { fearGreed, funding, capital },
  market: {
    crossAsset: {
      analysisEnd: '2026-10-30T00:25:00.000Z',
      closedReturns: {
        btc: { '24h': { state: 'available', value: -1.1 } },
        eth: { '24h': { state: 'available', value: -1.18 } },
        index: { '24h': { state: 'available', value: 0.82 } }
      }
    } as unknown as CrossAssetSnapshot,
    macroMarket: {
      state: 'available',
      readings: [
        { seriesId: 'dxy-real', level: 102.2, atMs: Date.parse('2026-10-30T00:25:00.000Z'), returns: { '24h': 0.43 } },
        { seriesId: 'xau-usd', level: 3996, atMs: Date.parse('2026-10-30T00:25:00.000Z'), returns: { '24h': -0.54 } }
      ]
    } as unknown as NonNullable<NonNullable<DailyBriefingFactPacket['market']>['macroMarket']>,
    macroRates: {
      state: 'available',
      readings: [
        { seriesId: 'DGS10', metricKey: 'US_10Y_YIELD', actual: 5, previous: 4.96, period: '2026-10-29' },
        { seriesId: 'DFII10', metricKey: 'US_REAL_YIELD_10Y', actual: 1.8, previous: 1.77, period: '2026-10-29' },
        // 分解的另一半：实际 10Y 与它成对（5.00 − 1.80 = 3.20）。
        { seriesId: 'T10YIE', metricKey: 'US_10Y_BREAKEVEN_INFLATION', actual: 3.2, previous: 3.22, period: '2026-10-29' }
      ],
      // 期限利差是**契约自己的序列**，单位是百分点（0.01bp 精度）：1.214pp 就是 121bp。
      // 夹具以前写成 121.4，等于把 bp 当成了契约单位——线上 0.24pp 因此被印成「0bp」。
      spreads: [
        { key: 'us10y-minus-us2y', actual: 1.214, previous: 1.18, period: '2026-10-29', window: [] }
      ]
    } as unknown as MacroRatesSnapshotView
  },
  enabled: { fearGreed: true, funding: true, stablecoin: true, etf: true, calendar: true },
  ...overrides
})


const positioning = (btcH24: number, ethH24: number): NonNullable<DailyBriefingFactPacket['positioning']> => ({
  state: 'available', asOf, window: '24h',
  btc: [{ observedAt: asOf, notionalUsd: 1_200_000_000 }],
  eth: [{ observedAt: asOf, notionalUsd: 800_000_000 }],
  change: { btc: { h24Pct: btcH24 }, eth: { h24Pct: ethH24 } }
} as unknown as NonNullable<DailyBriefingFactPacket['positioning']>)

const policyPath = (
  value: number,
  overrides: Readonly<{
    meetingDate?: string
    outcome?: 'no-change' | 'hike-25' | 'hike-50-plus' | 'cut-25' | 'cut-50-plus'
    distribution?: Readonly<Record<'no-change' | 'hike-25' | 'hike-50-plus' | 'cut-25' | 'cut-50-plus', number>>
  }> = {}
): NonNullable<DailyBriefingFactPacket['policyPath']> => ({
  meetingDate: overrides.meetingDate ?? '2026-12-09',
  daysUntilMeeting: 40,
  hasProjectionMaterials: true,
  phase: { kind: 'normal' },
  probability: { venue: 'polymarket', asOf, outcome: overrides.outcome ?? 'hike-25', value, ...(overrides.distribution ? { distribution: overrides.distribution } : {}) },
  staleness: 'live'
})

const scheduledEvent = (overrides: Readonly<{
  eventKey: string
  title: string
  scheduledAt: string
  category?: 'economic-indicator' | 'financial-event' | 'central-bank-activity'
  countryCode?: string
  countryName?: string
}>) => ({
  eventKey: overrides.eventKey,
  title: overrides.title,
  scheduledAt: overrides.scheduledAt,
  importance: 'high' as const,
  lifecycleState: 'scheduled' as const,
  category: overrides.category ?? 'economic-indicator' as const,
  ...(overrides.countryCode ? { countryCode: overrides.countryCode } : {}),
  ...(overrides.countryName ? { countryName: overrides.countryName } : {}),
  surprise: { direction: 'consensus-unavailable' as const }
})

describe('daily briefing document', () => {
  it('builds the six readings, market rows, news, macro, next and conclusion', () => {
    const document = buildDailyBriefingDocument({ packet: packet(), date: '2026-10-30' })

    expect(document.edition).toMatchObject({ date: '2026-10-30', locale: 'zh-CN', windowStart, windowHours: 24 })
    expect(document.status).toMatchObject({ readingsAvailable: 4, readingsTotal: 4 })
    expect(document.data.funds).toHaveLength(5)
    // Available readings are candidates, not floor rows: the editor decides what the day needs.
    expect(document.data.funds.every((row) => row.importance.tier === 'support')).toBe(true)
    expect(document.data.funds.find((row) => row.id === 'etf-btc')?.materiality).toMatchObject({ material: true, reasonCode: 'etf-flow' })
    expect(document.data.funds.find((row) => row.id === 'stablecoin')?.materiality).toMatchObject({ material: false })
    expect(document.data.funds.find((row) => row.id === 'stablecoin')?.visibility).toBe('shown')
    expect(document.data.sentiment.fearGreed?.importance.tier).toBe('support')
    expect(document.data.sentiment.fearGreed?.materiality).toMatchObject({ material: false })
    expect(document.data.market).toHaveLength(8)
    expect(document.data.market.find((row) => row.id === 'btc')?.importance.tier).toBe('must')
    expect(document.data.market.find((row) => row.id === 'btc')?.visibility).toBe('shown')
    expect(document.data.market.find((row) => row.id === 'index')?.materiality).toMatchObject({ material: false })
    expect(document.data.market.find((row) => row.id === 'index')?.visibility).toBe('shown')
    expect(document.data.market.find((row) => row.id === 'us10y')?.importance.tier).toBe('support')
    expect(document.data.market.find((row) => row.id === 'us10y')?.materiality).toMatchObject({ material: false })
    expect(document.data.market.find((row) => row.id === 'us10y')?.change).toMatchObject({ unit: 'bp', value: 4 })
    expect(document.data.market.find((row) => row.id === 'us10y-real')).toMatchObject({ value: { number: 1.8, format: 'yield' } })

    expect(document.news.items.map((item) => item.itemId)).toEqual(['n2', 'n1'])
    expect(document.news.macro.map((item) => item.eventKey)).toEqual(['US.CPI'])
    expect(document.next.focus?.eventKey).toBe('US.FOMC')
    expect(document.news.items[0]).toMatchObject({ polarity: 'bullish' })
    expect(document.news.items[0]).not.toHaveProperty('translatedTitle')
    expect(document.news.notes.macroEmpty).toBeUndefined()

    expect(document.conclusion?.topSignal).toMatchObject({
      horizon: 'medium', direction: 'bearish', confidence: 'medium', citations: [1]
    })
    expect(document.conclusion?.counterEvidence[0]?.citations).toEqual([1])
    expect(document.conclusion?.counterEvidence[1]?.citations).toEqual([2])
    expect(document.citations.map((entry) => entry.refId)).toEqual(['ev-2', 'ev-3'])
    expect(document.citations[0]).toMatchObject({ sourceLabel: 'ETF flows', observedAt: '2026-10-28T00:00:00.000Z', statement: 'ETF 资金流印证。' })
    expect(document.conclusion?.invalidations).toHaveLength(1)
    expect(document.lede.source).toBe('template')
    expect(document.lede.text).toBe('')
  })

  it('未分级的事件不进「过去 24 小时宏观」：缺省不许当高', () => {
    // R44 §4.4 ①：未分级（字段不出现）的事件即使窗口内、已发布，也不进高影响列表。
    // 把筛子改成「没有档就当高」→ 这条立刻红（列表里多出这条）。
    const base = packet()
    const ungraded = {
      eventKey: 'US.UNRATED.2026-M10', title: '未分级指标', metricKey: 'US.UNRATED.SA.LEVEL',
      scheduledAt: '2026-10-29T12:30:00.000Z', lifecycleState: 'released' as const,
      category: 'economic-indicator' as const, actual: '1.2', consensus: '1.0',
      surprise: { direction: 'beat' as const, value: 0.2, unit: 'pp' as const }
    }
    const document = buildDailyBriefingDocument({
      packet: { ...base, calendar: { state: 'available', events: [ungraded] } },
      date: '2026-10-30'
    })
    expect(document.news.macro.map((item) => item.eventKey)).toEqual([])
    expect(document.news.notes.macroHighImpactCount).toBeUndefined()
  })

  it('says the week is not rated yet when no event carries a grade, and prints the real schedule', () => {
    // R44 §6.2：整周有事件、但一条已分级的都没有 → 属于「我们还没分级」，并列出真实排期。
    const base = packet()
    const ungradedCpi = {
      eventKey: 'US.CPI.NSA.YOY', title: 'CPI 年率', metricKey: 'US.CPI.NSA.YOY',
      scheduledAt: '2026-11-03T13:30:00.000Z', lifecycleState: 'scheduled' as const,
      category: 'economic-indicator' as const, surprise: { direction: 'consensus-unavailable' as const }
    }
    const document = buildDailyBriefingDocument({
      packet: { ...base, calendar: { state: 'available', events: [ungradedCpi] } },
      date: '2026-10-30'
    })

    expect(document.next.focus).toBeUndefined()
    expect(document.next.items).toEqual([])
    expect(document.next.note).toBe('next-7d-importance-unknown')
    expect(document.next.tier1Upcoming?.[0]).toMatchObject({ metricKey: 'US.CPI.NSA.YOY', releaseDate: '2026-11-03' })
  })

  it('drops a first-tier event whose grade is not high, and still says there is no high-impact event', () => {
    // 同族的 CPI，但档是中：R44 之后按档，不按身份。这一周**已分级**，所以不说「没分级」。
    const base = packet()
    const mediumCpi = {
      eventKey: 'US.CPI.NSA.YOY', title: 'CPI 年率', metricKey: 'US.CPI.NSA.YOY', importance: 'medium' as const,
      scheduledAt: '2026-11-03T13:30:00.000Z', lifecycleState: 'scheduled' as const,
      category: 'economic-indicator' as const, surprise: { direction: 'consensus-unavailable' as const }
    }
    const document = buildDailyBriefingDocument({
      packet: { ...base, calendar: { state: 'available', events: [mediumCpi] } },
      date: '2026-10-30'
    })

    expect(document.next.items).toEqual([])
    expect(document.next.focus).toBeUndefined()
    expect(document.next.note).toBe('next-7d-no-high-impact-event')
    expect(document.next.tier1Upcoming).toBeUndefined()
  })

  it('never copies the analysis conclusion into an edition of another language (A0.9)', () => {
    // 用户 2026-11-06 报的真库现象：英文版次的结论与引用整段是中文。分析摘要只有一种语言，
    // 逐字复制进另一种语言的版次就是「英文外壳、中文正文」——这里一律不进；编辑模型随后用
    // 自己写的同语言版本替代（`applyDailyBriefingEditorial`）。
    const document = buildDailyBriefingDocument({ packet: packet({ locale: 'en-US' }), date: '2026-10-30' })

    expect(document.edition.locale).toBe('en-US')
    expect(document.conclusion?.summary).toBe('')
    expect(document.conclusion?.conditions).toHaveLength(0)
    expect(document.conclusion?.counterEvidence).toHaveLength(0)
    expect(document.conclusion?.invalidations).toHaveLength(0)
    expect(document.conclusion?.caveats).toHaveLength(0)
    expect(document.conclusion?.topSignal).toBeNull()
    expect(document.citations.every((entry) => entry.statement === undefined)).toBe(true)
  })

  it('keeps the analysis conclusion when it is in the edition’s own language', () => {
    // 反证：同一份分析摘要、中文版次，结论与引用照旧在——不是把结论块整个扔掉。
    const document = buildDailyBriefingDocument({ packet: packet(), date: '2026-10-30' })

    expect(document.conclusion?.summary).toBe('稳定币持续收缩、ETF 赎回带走买盘。')
    expect(document.conclusion?.counterEvidence).toHaveLength(2)
    expect(document.citations.some((entry) => entry.statement === 'ETF 资金流印证。')).toBe(true)
  })

  it('prints a claim once, even when it cites several evidence items', () => {
    // 用户 2026-11-24：同一句理由挂三条证据时，读者在「证据」里看到同一句重复三遍——那不是三条
    // 证据，是一句话被数了三遍。句子只留在第一条引用上，其余条目只给来源。
    const base = packet()
    const document = buildDailyBriefingDocument({
      packet: {
        ...base,
        conclusion: {
          ...base.conclusion!,
          summary: {
            ...summary,
            directions: summary.directions.map((entry) => entry.horizon === 'medium'
              ? { ...entry, evidenceRefIds: ['ev-2', 'ev-3'] }
              : entry)
          }
        }
      },
      date: '2026-10-30'
    })

    expect(document.conclusion?.topSignal?.rationale).toBe('ETF 资金流印证。')
    expect(document.conclusion?.topSignal?.citations).toEqual([1, 2])
    const statements = document.citations.flatMap((entry) => (entry.statement === undefined ? [] : [entry.statement]))
    expect(statements.filter((statement) => statement === 'ETF 资金流印证。')).toHaveLength(1)
    // 通用不变量：证据清单里任何一句话都不许出现第二次。
    expect(new Set(statements).size).toBe(statements.length)
  })

  it('lists only events that have a name in the edition’s language (A0.9)', () => {
    // 真机：英文版次的「接下来」印着中文讲话名。源里只有中文名的（央行讲话那条源）在英文版**不列**，
    // 少列几条是允许的，不当数据缺口；中文版次照列。
    const speech = {
      eventKey: 'CB.SPEECH', title: '芝加哥联储主席古尔斯比发表讲话', scheduledAt: '2026-10-31T02:00:00.000Z',
      importance: 'high' as const, lifecycleState: 'scheduled' as const, category: 'central-bank-activity' as const,
      surprise: { direction: 'consensus-unavailable' as const }
    }
    const registered = {
      eventKey: 'US.CORE.CPI', title: 'core-cpi', titleKey: 'core-cpi', scheduledAt: '2026-10-31T02:00:00.000Z',
      importance: 'high' as const, lifecycleState: 'scheduled' as const, category: 'economic-indicator' as const,
      surprise: { direction: 'consensus-unavailable' as const }
    }

    const english = buildDailyBriefingDocument({
      packet: packet({ locale: 'en-US', calendar: { state: 'available', events: [registered, speech] } }),
      date: '2026-10-30'
    })
    const englishNames = [english.next.focus, ...english.next.items].filter((item) => item !== undefined).map((item) => item.titleKey ?? item.title)
    expect(englishNames).toContain('core-cpi')
    expect(englishNames.join(' ')).not.toMatch(/[\u3400-\u9fff]/)
    // 少列一条不产生缺口/警告：那是源的能力限制，不是这次读失败。
    expect(english.next.note).toBeUndefined()

    const chinese = buildDailyBriefingDocument({
      packet: packet({ calendar: { state: 'available', events: [registered, speech] } }),
      date: '2026-10-30'
    })
    expect([chinese.next.focus, ...chinese.next.items].filter((item) => item !== undefined).map((item) => item.title).join(' ')).toContain('芝加哥联储')
  })

  it('keeps a released high-impact event without consensus in the macro list', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        calendar: {
          state: 'available',
          events: [{
            eventKey: 'US.PPI', title: 'ppi', scheduledAt: '2026-10-29T12:30:00.000Z', importance: 'high',
            lifecycleState: 'released', category: 'economic-indicator', actual: '0.4%', previous: '0.2%',
            surprise: { direction: 'consensus-unavailable' }
          }]
        }
      }),
      date: '2026-10-30'
    })

    // No consensus must not remove or downgrade the release: it stays a high-impact macro fact the
    // limits section can report as a consensus gap.
    expect(document.news.macro).toHaveLength(1)
    expect(document.news.macro[0]).toMatchObject({ eventKey: 'US.PPI', importance: 'high', actual: '0.4%', previous: '0.2%' })
    expect(document.news.macro[0]?.consensus).toBeUndefined()
    expect(document.news.macro[0]?.surprise.direction).toBe('consensus-unavailable')
    expect(document.news.macro[0]?.visibility).toBeUndefined()
  })

  it('shows every candidate and keeps the key floor event first, with no cap (2026-11-06)', () => {
    const events = Array.from({ length: 6 }, (_, index) => ({
      eventKey: `US.EVENT_${index}`, title: `event ${index}`, scheduledAt: `2026-10-29T${String(12 + index).padStart(2, '0')}:30:00.000Z`,
      importance: 'high' as const, lifecycleState: 'released' as const, category: 'economic-indicator' as const,
      actual: `${index + 1}.0%`, previous: `${index}.0%`, consensus: `${index + 0.5}%`,
      surprise: { direction: 'beat' as const, value: index === 5 ? 1 : 0.1, unit: 'pp' as const }
    }))
    const document = buildDailyBriefingDocument({
      packet: packet({ calendar: { state: 'available', events } }),
      date: '2026-10-30'
    })

    expect(document.news.macroCandidates).toHaveLength(6)
    // 不再截断：AI 判定有用的全部显示（用户 2026-11-06），没有"另 N 条未列出"这回事。
    expect(document.news.macro).toHaveLength(6)
    // 排序口径（架构师 2026-11-28）：整栏按 `scheduledAt` 降序，时刻列单调不增。
    // 这里 EVENT_5 排第一是因为它时刻最晚，不再是因为它惊讶值最大——那正是这条要改的东西。
    const times = document.news.macro.map((item) => item.scheduledAt)
    expect(times).toEqual([...times].sort((left, right) => right.localeCompare(left)))
    expect(document.news.macro[0]?.eventKey).toBe('US.EVENT_5')
    // 兜底那条即使惊讶值最大，也不再被提到最前面（它本来就在候选里）。
    expect(document.news.macro.map((item) => item.eventKey)).toContain('US.EVENT_5')
  })

  // 用户 2026-11-06：「所有央行活动和金融事件，暂时都不要显示在 24h 宏观事件里面」。
  // 按**类别**判，不按"有没有值"判——以后补上数值也不许自己冒出来；经济数据照常显示。
  it('这一栏按时间轴排：混排时刻单调不增，期权到期也按自己的时刻落位', () => {
    const events = [
      // 08:00 的到期、09:30 与 12:00 的两条发布：三种行都进这一栏，顺序只由时刻决定。
      {
        eventKey: 'evt.options-expiry', title: 'BTC/ETH 期权月度到期', metricKey: 'evt.options-expiry',
        category: 'financial-event' as const, countryCode: 'GLB', importance: 'high' as const,
        lifecycleState: 'scheduled' as const, scheduledAt: '2026-10-29T08:00:00.000Z',
        surprise: { direction: 'consensus-unavailable' as const }
      },
      {
        eventKey: 'US.A', title: 'A', category: 'economic-indicator' as const, importance: 'high' as const,
        lifecycleState: 'released' as const, scheduledAt: '2026-10-29T09:30:00.000Z',
        actual: '1.0%', previous: '0.9%', consensus: '1.0%',
        surprise: { direction: 'inline' as const, value: 0, unit: 'pp' as const }
      },
      {
        eventKey: 'US.B', title: 'B', category: 'economic-indicator' as const, importance: 'high' as const,
        lifecycleState: 'released' as const, scheduledAt: '2026-10-29T12:00:00.000Z',
        actual: '2.0%', previous: '1.0%', consensus: '1.2%',
        surprise: { direction: 'beat' as const, value: 0.8, unit: 'pp' as const }
      }
    ]
    const document = buildDailyBriefingDocument({
      packet: packet({ calendar: { state: 'available', events } }),
      date: '2026-10-30'
    })
    const times = document.news.macro.map((item) => item.scheduledAt)
    expect(times).toEqual(['2026-10-29T12:00:00.000Z', '2026-10-29T09:30:00.000Z', '2026-10-29T08:00:00.000Z'])
    // 惊讶值最大的 B 排第一是因为它时刻最晚；换成惊讶排序它仍第一，但 A 与到期行的先后会乱。
    expect(times.every((value, index) => index === 0 || times[index - 1]! >= value)).toBe(true)
    expect(document.news.macro.map((item) => item.eventKey)).toContain('evt.options-expiry')
  })

  it('兜底那条「必须在列」与「排第几」是两件事：时刻最早也照样在列，只是排最后', () => {
    const events = [
      {
        eventKey: 'US.BIG', title: 'big surprise', category: 'economic-indicator' as const, importance: 'high' as const,
        lifecycleState: 'released' as const, scheduledAt: '2026-10-29T02:00:00.000Z',
        actual: '9.0%', previous: '1.0%', consensus: '1.0%',
        surprise: { direction: 'beat' as const, value: 8, unit: 'pp' as const }
      },
      {
        eventKey: 'US.SMALL', title: 'small', category: 'economic-indicator' as const, importance: 'high' as const,
        lifecycleState: 'released' as const, scheduledAt: '2026-10-29T12:00:00.000Z',
        actual: '1.0%', previous: '1.0%', consensus: '1.0%',
        surprise: { direction: 'inline' as const, value: 0, unit: 'pp' as const }
      }
    ]
    const document = buildDailyBriefingDocument({
      packet: packet({ calendar: { state: 'available', events } }),
      date: '2026-10-30'
    })
    const ids = document.news.macro.map((item) => item.eventKey)
    // 入选：兜底那条（惊讶最大）必须在列。
    expect(ids).toContain('US.BIG')
    // 顺序：它时刻最早，所以排最后——不再因为「兜底」被提到最前。
    expect(ids).toEqual(['US.SMALL', 'US.BIG'])
  })

  it('keeps central-bank and financial events out of the 24h macro block, and economic data in', () => {
    const base = (eventKey: string, category: 'economic-indicator' | 'financial-event' | 'central-bank-activity') => ({
      eventKey, title: eventKey, scheduledAt: '2026-10-29T12:30:00.000Z', importance: 'high' as const,
      lifecycleState: 'released' as const, category,
      actual: '3.4%', previous: '3.1%', consensus: '3.2%',
      surprise: { direction: 'beat' as const, value: 0.2, unit: 'pp' as const }
    })
    const events = [
      base('US.CPI', 'economic-indicator'),
      base('US.CLAIMS', 'economic-indicator'),
      base('US.FED.SPEECH', 'central-bank-activity'),
      base('US.TREASURY.AUCTION', 'financial-event')
    ]
    const document = buildDailyBriefingDocument({ packet: packet({ calendar: { state: 'available', events } }), date: '2026-10-30' })

    // 正文/导出读的是这一份，分析素材也读它：两类事件一处过滤，三处一致。
    expect(document.news.macro.map((item) => item.eventKey).sort()).toEqual(['US.CLAIMS', 'US.CPI'])
    expect(document.news.macroCandidates?.map((item) => item.eventKey) ?? []).not.toContain('US.FED.SPEECH')
    // 经济数据不受影响（对照组）。
    expect(document.news.macro.some((item) => item.eventKey === 'US.CPI')).toBe(true)
  })

  // 用户 2026-11-06：类别不可信时按名字兜底——讲话、发布会、纪要、决议一律按央行活动处理，
  // 而「官方银行利率」这种带值的指标名字不沾这些词，必须照常显示。两种语言都要管：英文版次读的是英文事件名。
  it('hides a speech by its name when the source called it an economic indicator', () => {
    const event = (eventKey: string, title: string, extra: Record<string, unknown> = {}) => ({
      eventKey, title, scheduledAt: '2026-10-29T12:30:00.000Z', importance: 'high' as const,
      lifecycleState: 'released' as const, category: 'economic-indicator' as const,
      surprise: { direction: 'inline' as const }, ...extra
    })
    const events = [
      event('EU.LAGARDE.SPEECH', '欧洲央行行长拉加德、管委多伦茨发表讲话'),
      event('GB.BOE.PRESS', '英国央行行长贝利召开货币政策新闻发布会'),
      event('GB.OFFICIAL.RATE', '官方银行利率', { actual: '4.00%', previous: '3.75%' })
    ]
    const document = buildDailyBriefingDocument({ packet: packet({ calendar: { state: 'available', events } }), date: '2026-10-30' })
    expect(document.news.macro.map((item) => item.eventKey)).toEqual(['GB.OFFICIAL.RATE'])
  })

  it('applies the same name fallback to english event titles', () => {
    const event = (eventKey: string, title: string) => ({
      eventKey, title, scheduledAt: '2026-10-29T12:30:00.000Z', importance: 'high' as const,
      lifecycleState: 'released' as const, category: 'economic-indicator' as const, surprise: { direction: 'inline' as const }
    })
    const events = [
      event('US.FED.SPEECH', 'Fed Chair Powell speech on the economic outlook'),
      event('GB.BOE.MINUTES', 'Minutes of the Bank of England Monetary Policy Committee'),
      event('US.CPI', 'Consumer Price Index (YoY)')
    ]
    const document = buildDailyBriefingDocument({ packet: packet({ calendar: { state: 'available', events } }), date: '2026-10-30' })
    expect(document.news.macro.map((item) => item.eventKey)).toEqual(['US.CPI'])
  })

  it('hides a speech whose category is missing', () => {
    // 老文档、或者换了个源没给类别：名字是讲话就还是不许冒出来。
    const events = [{
      eventKey: 'US.FED.SPEECH', title: '美联储主席鲍威尔发表讲话', scheduledAt: '2026-10-29T12:30:00.000Z',
      importance: 'high' as const, lifecycleState: 'released' as const, surprise: { direction: 'inline' as const },
      // 源没给类别时读到的就是 undefined：这三类在类型上必填，这里显式抹掉来模拟那种一行。
      category: undefined as unknown as 'economic-indicator'
    }]
    const document = buildDailyBriefingDocument({ packet: packet({ calendar: { state: 'available', events } }), date: '2026-10-30' })
    expect(document.news.macro).toHaveLength(0)
  })

  it('decides by category, so a valued speech or auction stays hidden', () => {
    // 判据是类别不是"有没有值"：这两个事件都带着实际值，仍然不许出现。
    expect(briefingMacroCategoryVisible('central-bank-activity')).toBe(false)
    expect(briefingMacroCategoryVisible('financial-event')).toBe(false)
    expect(briefingMacroCategoryVisible('economic-indicator')).toBe(true)
    // 老文档/旧日历没有类别时按"显示"处理，不许因为缺字段就吞掉一行。
    expect(briefingMacroCategoryVisible(undefined)).toBe(true)
  })

  it('carries "the release time was not published" into both sections instead of a made-up time', () => {
    // 只公布了日期的事件：文档里留日期 + 标记，`scheduledAt` 只是排序位。
    // 同一份日期只有两档去处——已经发生的进「过去 24 小时」，还没发生的进「接下来」。
    const document = buildDailyBriefingDocument({
      packet: packet({
        calendar: {
          state: 'available',
          events: [
            {
              eventKey: 'US.CPI', title: 'CPI', scheduledAt: '2026-10-29T00:00:00.000Z',
              releaseTimeNotPublished: true, releaseDate: '2026-10-29',
              importance: 'high', lifecycleState: 'released', category: 'economic-indicator',
              actual: '3.4%', previous: '3.1%', consensus: '3.2%', surprise: { direction: 'beat', value: 0.2, unit: 'pp' }
            },
            {
              eventKey: 'US.NFP', title: 'NFP', scheduledAt: '2026-10-31T00:00:00.000Z',
              releaseTimeNotPublished: true, releaseDate: '2026-10-31',
              importance: 'high', lifecycleState: 'scheduled', category: 'economic-indicator',
              surprise: { direction: 'consensus-unavailable' }
            }
          ]
        }
      }),
      date: '2026-10-30'
    })
    const macro = document.news.macro.find((item) => item.eventKey === 'US.CPI')
    expect(macro).toMatchObject({ scheduledAt: '2026-10-29T00:00:00.000Z', releaseTimeNotPublished: true, releaseDate: '2026-10-29' })
    const next = [document.next.focus, ...document.next.items].find((item) => item?.eventKey === 'US.NFP')
    expect(next).toMatchObject({ releaseTimeNotPublished: true, releaseDate: '2026-10-31' })
  })

  it('keeps a date-only event from yesterday in the past-24h list when its date position sits before the window start', () => {
    // 反例（Chief 2026-11-11）：UTC 读者 07:00 截止 → 窗口起点是昨天 07:00Z；只公布日期的那一场
    // 日期位在昨天 00:00Z，**在窗口起点之前**。按瞬间判会被整条丢掉，等于把「有事件」说成「没有事件」。
    // 归属按日期判：昨天 ∈ [昨天, 今天] → 仍在过去 24 小时（且只有日期，正文画日期 + 一句话）。
    const document = buildDailyBriefingDocument({
      packet: packet({
        asOf: '2026-10-29T07:00:00.000Z',
        windowStart: '2026-10-28T07:00:00.000Z',
        windowEnd: '2026-10-29T07:00:00.000Z',
        timeZone: 'UTC',
        calendar: {
          state: 'available',
          events: [{
            eventKey: 'US.CPI', title: 'CPI', scheduledAt: '2026-10-28T00:00:00.000Z',
            releaseTimeNotPublished: true, releaseDate: '2026-10-28',
            importance: 'high', lifecycleState: 'released', category: 'economic-indicator',
            actual: '3.4%', surprise: { direction: 'beat', value: 0.2, unit: 'pp' }
          }]
        }
      }),
      date: '2026-10-29'
    })
    expect(document.news.macro.map((item) => item.eventKey)).toEqual(['US.CPI'])
    expect(document.news.macro[0]).toMatchObject({ releaseTimeNotPublished: true, releaseDate: '2026-10-28' })
  })

  it('利率三格：实际 10Y 与通胀补偿成对，且版面上并排的三个数能互减', () => {
    const document = buildDailyBriefingDocument({ packet: packet(), date: '2026-10-30' })
    const nominal = document.data.market.find((row) => row.id === 'us10y')
    const real = document.data.market.find((row) => row.id === 'us10y-real')
    const breakeven = document.data.market.find((row) => row.id === 'breakeven')
    expect(real).toMatchObject({ value: { number: 1.8, format: 'yield' } })
    // 通胀补偿是百分点、不是利率：印成 3.20% 会让读者把它当成第三个收益率。
    expect(breakeven).toMatchObject({ value: { number: 3.2, format: 'pp' } })
    // 读者拿版面上的两个数一减，必须得到第三个。这条就是「派生值只许算一次」的端到端判据。
    expect(Number((nominal!.value!.number - real!.value!.number).toFixed(2))).toBe(breakeven!.value!.number)
  })

  it('缺一侧的分解就两个都不出：只印半个分解会被读成独立读数', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        market: {
          ...packet().market,
          macroRates: {
            state: 'available',
            readings: [
              { seriesId: 'DGS10', metricKey: 'US_10Y_YIELD', actual: 5, previous: 4.96, period: '2026-10-29' },
              { seriesId: 'DFII10', metricKey: 'US_REAL_YIELD_10Y', actual: 1.8, previous: 1.77, period: '2026-10-29' }
            ]
          } as unknown as MacroRatesSnapshotView
        }
      }),
      date: '2026-10-30'
    })
    expect(document.data.market.find((row) => row.id === 'us10y')).toBeDefined()
    expect(document.data.market.find((row) => row.id === 'us10y-real')).toBeUndefined()
    expect(document.data.market.find((row) => row.id === 'breakeven')).toBeUndefined()
  })

  it('期限利差直接取利率契约的价差序列，不在简报里自己减', () => {
    const document = buildDailyBriefingDocument({ packet: packet(), date: '2026-10-30' })
    // 夹具里 spread.actual = 1.214pp → 整数 bp 121；而 5.00 减去版面上任何一格都不等于 1.21。
    expect(document.data.market.find((row) => row.id === 'us10y')?.spreadTo2yBp).toBe(121)
    expect(document.data.market.find((row) => row.id === 'us10y-real')?.spreadTo2yBp).toBeUndefined()
    expect(document.data.market.find((row) => row.id === 'breakeven')?.spreadTo2yBp).toBeUndefined()
  })

  it('非交易日必印：周末也要让读者知道美股读数是哪天的收盘', () => {
    // 用户 2026-11-28 改了口径（旧的「周末不印」作废）：他周六打开看到纳指 −0.08%，
    // 会当成今天的盘，其实那是 11-27 半日市的收盘。所以周末也印，并带上读数日期。
    // asOf = 2026-11-28T07:30Z = 美东 11-28 02:30（周六）→ 「今天」是交易所当地的周六。
    const document = buildDailyBriefingDocument({
      packet: packet({
        asOf: '2026-11-28T07:30:00.000Z',
        tradingDayClosures: {
          closed: new Set(['2026-11-26']),
          earlyClose: new Map([['2026-11-27', '13:00']]),
          names: new Map([['2026-11-26', 'Thanksgiving Day']])
        }
      }),
      date: '2026-11-28'
    })
    // 周末用「周末」这个词（数据里只有 `weekend: true`，不编节日名、不留空括号）。
    expect(document.session).toMatchObject({ dayType: 'closed', weekend: true })
    expect(document.session?.name).toBeUndefined()
    // 半句：美股读数是哪一天的收盘——上一场已完成的交易时段（11-27 半日市）。
    expect(document.session?.readingsDate).toBe('2026-11-27')
  })

  it('「今天」按交易所当地日历日判，不按读者时区', () => {
    // 北京 11-28 08:30（00:30Z）在美东还是 11-27 19:30（周五，半日市）；
    // 读者时区的今天已经是周六。按读者时区判会印「休市」，按交易所日历日判才是周五的半日市。
    const document = buildDailyBriefingDocument({
      packet: packet({
        asOf: '2026-11-28T00:30:00.000Z',
        tradingDayClosures: { closed: new Set(['2026-11-26']), earlyClose: new Map([['2026-11-27', '13:00']]) }
      }),
      date: '2026-11-28'
    })
    expect(document.session).toMatchObject({ dayType: 'early-close', closeLocal: '13:00' })
    expect(document.session?.weekend).toBeUndefined()
    expect(document.session?.readingsDate).toBeUndefined()
  })

  it('交易所确认的休市日：名字用源给的原名，不是「周末」', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        asOf: '2026-11-26T14:00:00.000Z',
        tradingDayClosures: {
          closed: new Set(['2026-11-26']), earlyClose: new Map(), names: new Map([['2026-11-26', 'Thanksgiving Day']])
        }
      }),
      date: '2026-11-26'
    })
    expect(document.session).toMatchObject({ dayType: 'closed', name: 'Thanksgiving Day' })
    expect(document.session?.weekend).toBeUndefined()
  })

  it('10Y 没有可读值时，那一格不挂孤立的利差（「较」会没有主语）', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        market: {
          ...packet().market,
          macroRates: {
            state: 'available',
            // 10Y 那一行在，但它的值不可用（`actual` 不是有限数 → `ratesRow` 判 unavailable），
            // 而价差序列有值：旧写法会给这一格印出孤立的「较 2Y +121bp」。
            readings: [
              { seriesId: 'DGS10', metricKey: 'US_10Y_YIELD', actual: Number.NaN, period: '2026-10-29' }
            ],
            spreads: [
              { key: 'us10y-minus-us2y', actual: 1.214, previous: 1.18, period: '2026-10-29', window: [] }
            ]
          } as unknown as MacroRatesSnapshotView
        }
      }),
      date: '2026-10-30'
    })
    const row = document.data.market.find((entry) => entry.id === 'us10y')!
    expect(row.state).toBe('unavailable')
    expect(row.value).toBeNull()
    // 名字还在（缺口行照常显示），利差不出现——没有那个 4.92%，「较 2Y」就没有主语。
    expect(row).not.toHaveProperty('spreadTo2yBp')
  })

  it('今天开不开市进页头：三种日型各一句，没表就不出现', () => {
    // 「今天」按交易所当地日历日判：asOf 取美东当天 10:00，闭市表那一格才对得上。
    const etNoon = '2026-10-30T14:00:00.000Z'
    const closed = buildDailyBriefingDocument({
      packet: packet({
        asOf: etNoon,
        tradingDayClosures: {
          closed: new Set(['2026-10-30']),
          earlyClose: new Map(),
          names: new Map([['2026-10-30', 'Thanksgiving Day']])
        }
      }),
      date: '2026-10-30'
    })
    expect(closed.session).toMatchObject({ dayType: 'closed', name: 'Thanksgiving Day' })

    const early = buildDailyBriefingDocument({
      packet: packet({
        asOf: etNoon,
        tradingDayClosures: { closed: new Set(), earlyClose: new Map([['2026-10-30', '13:00']]) }
      }),
      date: '2026-10-30'
    })
    expect(early.session).toMatchObject({ dayType: 'early-close', closeLocal: '13:00' })

    const late = buildDailyBriefingDocument({
      packet: packet({ asOf: etNoon, tradingDayClosures: { closed: new Set(), earlyClose: new Map(), lateOpen: new Set(['2026-10-30']) } }),
      date: '2026-10-30'
    })
    expect(late.session).toMatchObject({ dayType: 'late-open' })

    // 表不可用就不出现：规则算得出「大概率开市」，算不出「为什么休市」，也编不出假日名。
    expect(buildDailyBriefingDocument({ packet: packet(), date: '2026-10-30' }).session).toBeUndefined()
    // 普通交易日没有这一句。
    expect(buildDailyBriefingDocument({
      packet: packet({ tradingDayClosures: { closed: new Set(['2026-11-26']), earlyClose: new Map() } }),
      date: '2026-10-30'
    }).session).toBeUndefined()
  })

  it('writes the period identity into the edition at the current schema', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({ asOf: '2026-10-30T00:30:12.345Z', windowEnd: asOf }),
      date: '2026-10-30'
    })

    // 14 起宏观事件带自己的 `lifecycleState`，15 起新闻源静默/失败进文档（`02` v2.167），
    // 16 起宏观/接下来两栏可带「官方没公布发布时刻」的日期与标记。
    // 20 起读数行可带「近 20 个采样日的分位」与极值标记（用户 2026-11-30）；字段缺席＝这一期没有分位。
    expect(document.schemaVersion).toBe(20)
    // The id is a name, not the clock: this version's single fixed period.
    expect(document.edition.periodId).toBe('default')
    // The nominal cutoff, not the (later) actual generation moment; ISO milliseconds like generatedAt.
    expect(document.edition.periodTime).toBe(asOf)
    expect(document.edition.generatedAt).toBe('2026-10-30T00:30:12.345Z')
    expect(document.edition.periodTime).toMatch(/\.\d{3}Z$/)
    expect(document.edition.periodKind).toBe('scheduled')
    // The scheduled daily run of this version: never recorded as a catch-up or a retry.
    expect(document.edition.runTrigger).toBe('scheduled')
  })

  it('writes the identity of the run it belongs to, not a literal default period', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        periodId: 'period_x',
        periodTime: '2026-10-30T07:00:00.000Z',
        periodKind: 'manual',
        runTrigger: 'retry'
      }),
      date: '2026-10-30'
    })

    // A non-default period's edition must not be filed under `default`, and a retry must not claim
    // it ran on schedule: both facts travel from the run into the document.
    expect(document.edition).toMatchObject({
      periodId: 'period_x',
      periodTime: '2026-10-30T07:00:00.000Z',
      periodKind: 'manual',
      runTrigger: 'retry'
    })
  })

  it('records the packet window that generation actually read', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        windowStart: '2026-10-28T00:30:00.000Z',
        windowEnd: asOf,
        windowHours: 48
      }),
      date: '2026-10-30'
    })

    expect(document.schemaVersion).toBe(dailyBriefingPolicy.schemaVersion)
    expect(document.edition).toMatchObject({
      windowStart: '2026-10-28T00:30:00.000Z',
      windowEnd: asOf,
      windowHours: 48
    })
  })

  it('compares the edition with the previous day', () => {
    const previous = buildDailyBriefingDocument({ packet: packet(), date: '2026-10-29' })
    const previousAltered = {
      ...previous,
      edition: { ...previous.edition, date: '2026-10-29' },
      conclusion: previous.conclusion ? { ...previous.conclusion, direction: 'bullish' as const } : null,
      data: {
        ...previous.data,
        funds: previous.data.funds.map((row) => row.id === 'stablecoin' && row.value
          ? { ...row, value: { ...row.value, number: row.value.number + 100_000_000 } }
          : row)
      }
    }
    const document = buildDailyBriefingDocument({ packet: packet(), date: '2026-10-30', previous: previousAltered })
    expect(document.comparison).toMatchObject({ previousDate: '2026-10-29', directionChanged: true, previousDirection: 'bullish' })
    expect(document.comparison?.stablecoinDelta).toBe(-100_000_000)
  })

  it('leads the stablecoin row with its 1d change and keeps the longer windows behind it', () => {
    const document = buildDailyBriefingDocument({ packet: packet(), date: '2026-10-30' })
    const stablecoin = document.data.funds.find((row) => row.id === 'stablecoin')

    // The level stays in `value` for the caption; the headline is the move, not the quarter-trillion.
    expect(stablecoin?.value).toMatchObject({ number: 253_033_903_673.4, format: 'usd' })
    expect(stablecoin?.change).toMatchObject({ value: -0.3324, unit: 'percent', window: '1d' })
    expect(stablecoin?.auxiliaryChanges).toEqual([
      { value: -843_904_300.6, unit: 'usd', window: '1d' },
      { value: -0.8134, unit: 'percent', window: '7d' },
      { value: -2.2699, unit: 'percent', window: '30d' }
    ])
  })

  it('reads fear and greed as a point change against the previous publication', () => {
    const score = (value: number, observedAt: string): FearGreedSnapshotResult => ({
      state: 'available', asOf, score: value, bucket: 'fear', observedAt
    })
    const readings = (value: number, observedAt: string): DailyBriefingFactPacket['readings'] =>
      ({ fearGreed: score(value, observedAt), funding, capital })
    const previous = buildDailyBriefingDocument({
      packet: packet({ readings: readings(30, '2026-10-29T00:00:00.000Z') }),
      date: '2026-10-29'
    })
    const document = buildDailyBriefingDocument({
      packet: packet({ readings: readings(28, '2026-10-30T00:00:00.000Z') }),
      date: '2026-10-30',
      previous
    })

    // The window names the release cadence, not a day: the baseline is the previous publication.
    expect(document.data.sentiment.fearGreed?.change).toMatchObject({ value: -2, unit: 'points', window: 'publication-day' })
    expect(document.data.sentiment.fearGreed?.changeReason).toBeUndefined()
    expect(document.data.sentiment.fearGreed?.baselineAt).toBe('2026-10-29T00:00:00.000Z')
    expect(document.data.sentiment.fearGreed?.value).toMatchObject({ number: 28, format: 'score' })
  })

  it('keeps the last publication as the baseline when a day has no edition', () => {
    const score = (value: number, observedAt: string): FearGreedSnapshotResult => ({
      state: 'available', asOf, score: value, bucket: 'fear', observedAt
    })
    const readings = (value: number, observedAt: string): DailyBriefingFactPacket['readings'] =>
      ({ fearGreed: score(value, observedAt), funding, capital })
    // Sunday's edition was never generated: Friday's publication is still the last real value.
    const friday = buildDailyBriefingDocument({
      packet: packet({ readings: readings(30, '2026-10-30T00:00:00.000Z') }),
      date: '2026-10-30'
    })
    const document = buildDailyBriefingDocument({
      packet: packet({ readings: readings(34, '2026-11-02T00:00:00.000Z') }),
      date: '2026-11-02',
      previous: friday
    })

    expect(document.data.sentiment.fearGreed?.change).toMatchObject({ value: 4, unit: 'points', window: 'publication-day' })
    expect(document.data.sentiment.fearGreed?.baselineAt).toBe('2026-10-30T00:00:00.000Z')
  })

  it('states a missing baseline instead of inventing a zero change', () => {
    const withoutPrevious = buildDailyBriefingDocument({ packet: packet(), date: '2026-10-30' })
    expect(withoutPrevious.data.sentiment.fearGreed?.change).toBeNull()
    expect(withoutPrevious.data.sentiment.fearGreed?.changeReason).toBe('no-baseline')

    // An edition that read the same publication is not a second value: subtracting it would print a
    // zero that means "no new release" instead of "the index did not move".
    const samePublication = buildDailyBriefingDocument({ packet: packet(), date: '2026-10-27' })
    const document = buildDailyBriefingDocument({ packet: packet(), date: '2026-10-30', previous: samePublication })
    expect(document.data.sentiment.fearGreed?.change).toBeNull()
    expect(document.data.sentiment.fearGreed?.changeReason).toBe('no-baseline')
  })

  it('includes a high-impact event on the seventh local day', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        asOf: '2026-10-29T18:03:00.000Z', windowStart: '2026-10-28T18:03:00.000Z', windowEnd: '2026-10-29T18:03:00.000Z',
        calendar: {
          state: 'available',
          events: [{
            eventKey: 'US.NONFARM_PAYROLLS.RELEASE.2026-M10', title: 'nonfarm-payrolls', titleKey: 'nonfarm-payrolls',
            countryCode: 'US', countryName: 'United States', consensus: '29',
            scheduledAt: '2026-11-06T12:30:00.000Z', importance: 'high', lifecycleState: 'scheduled',
            category: 'economic-indicator', surprise: { direction: 'consensus-unavailable' }
          }]
        }
      }),
      date: '2026-10-30'
    })
    expect(document.next.focus).toMatchObject({ eventKey: 'US.NONFARM_PAYROLLS.RELEASE.2026-M10', countryCode: 'US', countryName: 'United States', consensus: '29' })
  })

  it('says where each stale row came from: snapshot, series return, series level, published', () => {
    // Every row that is not today's exact reading has to be able to say which reading it is; a row
    // that says nothing is the one a reader trusts as live.
    const stalePacket = packet({
      market: {
        crossAsset: {
          analysisEnd: '2026-10-27T00:00:00.000Z',
          closedReturns: { btc: { '24h': { state: 'available', value: -1.1 } } }
        } as unknown as CrossAssetSnapshot,
        macroMarket: {
          state: 'available',
          readings: [
            // Old enough to be stale, with a computed 24h move.
            { seriesId: 'dxy-real', level: 102.2, atMs: Date.parse('2026-10-20T00:25:00.000Z'), returns: { '24h': 0.43 } },
            // Old and no move at all: only the level survives.
            { seriesId: 'xau-usd', level: 3996, atMs: Date.parse('2026-10-20T00:25:00.000Z') }
          ]
        } as unknown as NonNullable<NonNullable<DailyBriefingFactPacket['market']>['macroMarket']>,
        macroRates: {
          state: 'available',
          readings: [{ seriesId: 'DGS10', metricKey: 'US_10Y_YIELD', actual: 5, period: '2026-10-14' }]
        } as unknown as MacroRatesSnapshotView
      },
    })
    const document = buildDailyBriefingDocument({ packet: stalePacket, date: '2026-10-30' })
    const row = (id: string) => document.data.market.find((entry) => entry.id === id)

    expect(row('btc')).toMatchObject({ state: 'stale', valueBasis: 'snapshot' })
    expect(row('dxy')).toMatchObject({ state: 'stale', valueBasis: 'series-return' })
    expect(row('gold')).toMatchObject({ state: 'stale', valueBasis: 'series-level' })
    expect(row('us10y')).toMatchObject({ state: 'stale', valueBasis: 'published' })
  })

  it('uses a persisted curve or last close when the exact 24h pair is missing', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        market: {
          crossAsset: {
            analysisEnd: '2026-10-30T00:25:00.000Z',
            closedReturns: { btc: { '24h': { state: 'unavailable', reason: 'missing' } }, eth: { '24h': { state: 'unavailable', reason: 'missing' } } },
            curves: { btc: [{ at: '2026-10-30T00:25:00.000Z', returnPercent: -0.43 }], eth: [{ at: '2026-10-30T00:25:00.000Z', returnPercent: -1.21 }] },
            lastClosed: { btc: { at: '2026-10-30T00:25:00.000Z', close: '80688' }, eth: { at: '2026-10-30T00:25:00.000Z', close: '2327.67' } }
          } as never
        }
      }),
      date: '2026-10-30'
    })
    expect(document.data.market.find((row) => row.id === 'btc')).toMatchObject({ state: 'stale', reason: 'stale-fallback', value: { number: -0.43, format: 'percent' }, valueBasis: 'curve' })
    expect(document.data.market.find((row) => row.id === 'eth')).toMatchObject({ state: 'stale', value: { number: -1.21, format: 'percent' }, valueBasis: 'curve' })
  })

  // 用户 2026-11-16：认不出角色的事件**不占「接下来」的席位、也不给分**。
  // 旧实现把「没认出来」兜底成流动性 78 分——等于把猜测伪装成判断。
  it('drops an event it cannot classify instead of scoring it as liquidity', () => {
    const unknown = {
      eventKey: 'NVDA.ALL_HANDS', title: '英伟达临时CEO召开全体员工会议',
      scheduledAt: '2026-11-02T17:00:00.000Z', importance: 'high' as const,
      lifecycleState: 'scheduled' as const, category: 'financial-event' as const,
      countryCode: 'US', countryName: 'United States', surprise: { direction: 'consensus-unavailable' as const }
    }
    expect(scoreBriefingNextRelevance(unknown)).toBeUndefined()

    const document = buildDailyBriefingDocument({
      packet: packet({ calendar: { state: 'available', events: [unknown] } }),
      date: '2026-10-30'
    })
    expect(document.next.focus).toBeUndefined()
    expect(document.next.items).toEqual([])
    // 也不许换一个方式把它塞进候选：候选是给模型读的，同样不该有它。
    expect((document.next.candidates ?? []).map((item) => item.eventKey)).not.toContain('NVDA.ALL_HANDS')
  })

  // 一级事件按身份进候选，不按 `importance`（Chief 2026-11-16）：narwhal 那批行重要性是空的，
  // 它们恰好是 CPI、非农这类最该出现的事件；重要性是我们缺的字段，不是判断它们不重要的理由。
  it('drops a first-tier event whose grade is unknown, and reports the week as unrated', () => {
    // R44 把「按身份放行」删了：同一场 CPI 没有档，就不再进候选——它是「我们还没分级」，
    // 不是「高影响」。读者拿到的是那句话 + 真实排期，而不是一场没判过的事件。
    const event = {
      eventKey: 'US.CPI.NSA.YOY.2026-10', title: '10月未季调消费者物价指数(年率)', titleKey: 'US.CPI.NSA.YOY',
      metricKey: 'US.CPI.NSA.YOY',
      scheduledAt: '2026-11-02T13:30:00.000Z', lifecycleState: 'scheduled' as const,
      category: 'economic-indicator' as const, surprise: { direction: 'consensus-unavailable' as const }
    }
    const document = buildDailyBriefingDocument({
      packet: packet({ calendar: { state: 'available', events: [event] } }),
      date: '2026-10-30'
    })
    expect(document.next.candidates).toBeUndefined()
    expect(document.next.note).toBe('next-7d-importance-unknown')
  })

  // 0xrouter 那条纪要没有 `metricKey`，以前只能靠源原文名认出来；现在**名字认不出档**，
  // 所以它也不该被抬进候选——这正是删掉标题正则要挡住的那件事。
  it('does not resurrect a first-tier event by its source title once it carries no grade', () => {
    const minutes = {
      eventKey: '9151f5c8-0000-4000-8000-000000000001', title: '美联储公布货币政策会议纪要',
      scheduledAt: '2026-11-02T19:00:00.000Z', lifecycleState: 'scheduled' as const,
      category: 'economic-indicator' as const, surprise: { direction: 'consensus-unavailable' as const }
    }
    const document = buildDailyBriefingDocument({
      packet: packet({ calendar: { state: 'available', events: [minutes] } }),
      date: '2026-10-30'
    })
    expect(document.next.candidates).toBeUndefined()
    expect(document.next.note).toBe('next-7d-importance-unknown')
  })

  it('keeps all same-release candidates for the agent to choose', () => {
    const event = (eventKey: string, titleKey: string) => ({
      eventKey, title: titleKey, titleKey, scheduledAt: '2026-11-06T12:30:00.000Z', importance: 'high' as const,
      lifecycleState: 'scheduled' as const, category: 'economic-indicator' as const,
      countryCode: 'US', countryName: 'United States', consensus: '29', surprise: { direction: 'consensus-unavailable' as const }
    })
    const document = buildDailyBriefingDocument({
      packet: packet({
        asOf: '2026-10-29T18:03:00.000Z', windowStart: '2026-10-28T18:03:00.000Z', windowEnd: '2026-10-29T18:03:00.000Z',
        calendar: { state: 'available', events: [event('US.AHE', 'average-hourly-earnings'), event('US.NFP', 'nonfarm-payrolls')] }
      }),
      date: '2026-10-30'
    })
    expect(document.next.candidates?.map((item) => item.eventKey)).toEqual(['US.AHE', 'US.NFP'])
  })

  it('gives every next candidate a crypto transmission role and ranks policy over regional growth', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        calendar: {
          state: 'available',
          events: [
            scheduledEvent({ eventKey: 'US.FOMC', title: 'FOMC rate decision', scheduledAt: '2026-11-02T18:00:00.000Z', category: 'central-bank-activity' }),
            scheduledEvent({ eventKey: 'US.CPI', title: 'CPI', scheduledAt: '2026-11-03T12:30:00.000Z' }),
            scheduledEvent({ eventKey: 'US.NONFARM_PAYROLLS', title: 'Nonfarm payrolls', scheduledAt: '2026-11-06T12:30:00.000Z' }),
            scheduledEvent({ eventKey: 'US.10Y_AUCTION', title: '10-year Treasury auction', scheduledAt: '2026-11-04T17:00:00.000Z', category: 'financial-event' }),
            scheduledEvent({ eventKey: 'US.SPOT_BITCOIN_ETF', title: 'Spot Bitcoin ETF decision', scheduledAt: '2026-11-05T20:00:00.000Z', category: 'financial-event' }),
            scheduledEvent({ eventKey: 'US.SEC_CRYPTO_RULE', title: 'SEC crypto rule', scheduledAt: '2026-11-05T21:00:00.000Z', category: 'financial-event' }),
            scheduledEvent({ eventKey: 'US.STABLECOIN_BILL', title: 'Stablecoin regulation bill', scheduledAt: '2026-11-04T15:00:00.000Z', category: 'financial-event' }),
            scheduledEvent({ eventKey: 'GLOBAL.EXCHANGE_HACK', title: 'Major exchange hack', scheduledAt: '2026-11-03T08:00:00.000Z', category: 'financial-event' }),
            scheduledEvent({ eventKey: 'CN.NBS_PMI', title: 'China NBS Manufacturing PMI', scheduledAt: '2026-10-31T01:00:00.000Z', countryCode: 'CN', countryName: 'China' }),
            scheduledEvent({ eventKey: 'GLOBAL.OPEC_MEETING', title: 'OPEC+ meeting', scheduledAt: '2026-11-01T10:00:00.000Z', category: 'financial-event' })
          ]
        }
      }),
      date: '2026-10-30'
    })
    const role = (eventKey: string) => document.next.candidates?.find((item) => item.eventKey === eventKey)?.relevance
    const score = (eventKey: string) => role(eventKey)?.score ?? 0

    expect(role('US.FOMC')?.role).toBe('rate-policy')
    expect(role('US.CPI')?.role).toBe('inflation')
    expect(role('US.NONFARM_PAYROLLS')?.role).toBe('labor')
    expect(role('US.10Y_AUCTION')?.role).toBe('liquidity')
    expect(role('US.SPOT_BITCOIN_ETF')?.role).toBe('etf')
    expect(role('US.SEC_CRYPTO_RULE')?.role).toBe('regulation')
    expect(role('US.STABLECOIN_BILL')?.role).toBe('stablecoin')
    expect(role('GLOBAL.EXCHANGE_HACK')?.role).toBe('exchange-risk')
    expect(role('CN.NBS_PMI')?.role).toBe('asia-risk')
    expect(role('GLOBAL.OPEC_MEETING')?.role).toBe('commodity')
    // Policy, inflation, labor, auctions, ETF, regulation and stablecoins all outrank the regional
    // spillovers; the earliest event (China PMI) is not the focus.
    for (const key of ['US.FOMC', 'US.CPI', 'US.NONFARM_PAYROLLS', 'US.10Y_AUCTION', 'US.SPOT_BITCOIN_ETF', 'US.SEC_CRYPTO_RULE', 'US.STABLECOIN_BILL']) {
      expect(score(key), key).toBeGreaterThan(score('CN.NBS_PMI'))
      expect(score(key), key).toBeGreaterThan(score('GLOBAL.OPEC_MEETING'))
    }
    expect(score('US.FOMC')).toBeGreaterThan(score('US.CPI'))
    expect(score('US.CPI')).toBeGreaterThan(score('US.NONFARM_PAYROLLS'))
    expect(document.next.focus?.eventKey).toBe('US.FOMC')
  })

  it('keeps the most relevant event as focus when a regional event is earlier', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        calendar: {
          state: 'available',
          events: [
            scheduledEvent({ eventKey: 'CN.NBS_PMI', title: 'China NBS Manufacturing PMI', scheduledAt: '2026-10-31T01:00:00.000Z', countryCode: 'CN', countryName: 'China' }),
            scheduledEvent({ eventKey: 'US.FOMC', title: 'FOMC', scheduledAt: '2026-11-02T18:00:00.000Z', category: 'central-bank-activity' })
          ]
        }
      }),
      date: '2026-10-30'
    })

    expect(document.next.focus?.eventKey).toBe('US.FOMC')
    expect(document.next.candidates?.map((item) => item.eventKey)).toEqual(['US.FOMC', 'CN.NBS_PMI'])
    expect(document.next.items.map((item) => item.eventKey)).toEqual(['CN.NBS_PMI'])
  })

  it('takes the nearest event when two candidates share a relevance score', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        calendar: {
          state: 'available',
          events: [
            scheduledEvent({ eventKey: 'US.CPI', title: 'CPI', scheduledAt: '2026-11-03T12:30:00.000Z' }),
            scheduledEvent({ eventKey: 'US.CORE_CPI', title: 'Core CPI', scheduledAt: '2026-11-02T12:30:00.000Z' })
          ]
        }
      }),
      date: '2026-10-30'
    })

    expect(document.next.candidates?.map((item) => item.eventKey)).toEqual(['US.CORE_CPI', 'US.CPI'])
    expect(document.next.focus?.eventKey).toBe('US.CORE_CPI')
  })

  it('caps the focus plus the next list at four events, ordered by relevance then time', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        calendar: {
          state: 'available',
          events: [
            scheduledEvent({ eventKey: 'CN.NBS_PMI', title: 'China NBS Manufacturing PMI', scheduledAt: '2026-10-31T01:00:00.000Z', countryCode: 'CN', countryName: 'China' }),
            scheduledEvent({ eventKey: 'GLOBAL.OPEC_MEETING', title: 'OPEC+ meeting', scheduledAt: '2026-11-01T10:00:00.000Z', category: 'financial-event' }),
            scheduledEvent({ eventKey: 'US.FOMC', title: 'FOMC', scheduledAt: '2026-11-02T18:00:00.000Z', category: 'central-bank-activity' }),
            scheduledEvent({ eventKey: 'US.CPI', title: 'CPI', scheduledAt: '2026-11-03T12:30:00.000Z' }),
            scheduledEvent({ eventKey: 'US.NONFARM_PAYROLLS', title: 'Nonfarm payrolls', scheduledAt: '2026-11-06T12:30:00.000Z' })
          ]
        }
      }),
      date: '2026-10-30'
    })

    expect(document.next.focus?.eventKey).toBe('US.FOMC')
    expect(document.next.items.map((item) => item.eventKey)).toEqual(['US.CPI', 'US.NONFARM_PAYROLLS', 'CN.NBS_PMI'])
    expect([document.next.focus, ...document.next.items]).toHaveLength(4)
    expect(document.next.candidates?.map((item) => item.eventKey)).toContain('GLOBAL.OPEC_MEETING')
  })

  it('keeps a readable document when the market sources are absent', () => {
    const document = buildDailyBriefingDocument({ packet: packet({ market: {} }), date: '2026-10-30' })
    // 六行：利率源整段缺席时，分解的两格也不出（实际 10Y 与通胀补偿成对，缺一两个都不出），
    // 只剩 10Y 那一行的缺口；纳指/美元/黄金与 BTC/ETH 各留自己的缺口行。
    expect(document.data.market).toHaveLength(6)
    expect(document.data.market.find((row) => row.id === 'btc')).toMatchObject({
      state: 'unavailable', reason: 'query-failed'
    })
    expect(document.data.market.find((row) => row.id === 'btc')?.importance.tier).toBe('must')
    expect(document.status.readingsAvailable).toBe(4)
  })

  it('writes explicit empty notes instead of blank sections', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        conclusion: null,
        news: { state: 'empty', items: [] },
        calendar: { state: 'source-disabled', events: [] }
      }),
      date: '2026-10-30'
    })
    expect(document.conclusion).toBeNull()
    expect(document.news.notes).toEqual({
      newsEmpty: 'no-directional-news',
      macroEmpty: 'calendar-source-disabled'
    })
    expect(document.next.note).toBe('calendar-source-disabled')
    expect(document.data.sentiment.news).toMatchObject({ state: 'empty', itemCount: 0 })
  })

  // `A0.8` 的核心判据：日历过期时写「读不到」，不许写「没有」。夹具照 11-05 那期的真实形状：
  // 截止 07:00，最后一次成功采集在前天 13:27（差约 42 小时）。
  it('says "not readable" — never "nothing" — when the calendar is stale', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        asOf: '2026-10-30T00:30:00.000Z',
        calendar: { state: 'available', events: [] },
        calendarFreshness: { state: 'available', lastCollectedAt: '2026-10-28T06:27:00.000Z', catchUp: { state: 'timeout', timeoutMs: 90_000 } }
      }),
      date: '2026-10-30'
    })
    // 补采超时有自己的一句，不是「采集失败」、更不是「没有」。
    expect(document.news.notes.macroEmpty).toBe('calendar-catch-up-timeout')

    const stale = buildDailyBriefingDocument({
      packet: packet({
        calendar: { state: 'available', events: [] },
        calendarFreshness: { state: 'available', lastCollectedAt: '2026-10-28T06:27:00.000Z', catchUp: { state: 'skipped' } }
      }),
      date: '2026-10-30'
    })
    expect(stale.news.notes.macroEmpty).toBe('calendar-stale')
    expect(stale.news.notes.macroEmptyHours).toBe(42)
    expect(stale.news.notes.macroEmpty).not.toBe('past-24h-no-high-impact-release')

    // 没有读数（旧调用方 / 夹具）：也只能说「读不到」。
    const unread = buildDailyBriefingDocument({
      packet: packet({ calendar: { state: 'available', events: [] } }), date: '2026-10-30'
    })
    expect(unread.news.notes.macroEmpty).toBe('calendar-unavailable')
  })

  // 2026-11-14：补跑改成排作业后返回 `{state:'completed'}`，契约里没有这一种。它不能被写成
  // 「最近一次日历采集失败」——读者会以为源坏了；也不能写成「没有事件」。它有自己的那句话。
  // 用户 2026-11-16（架构复核）：补跑失败 ≠ 采集历史失败。我们触发的那次补采没成功，
  // 不能写成「最近一次日历采集失败」——那是把一件我们做过的事说成源的长期状态。
  it('gives a failed catch-up its own reason, not "the last collection failed"', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        calendar: { state: 'available', events: [] },
        calendarFreshness: {
          state: 'available',
          lastCollectedAt: '2026-10-28T06:27:00.000Z',
          catchUp: { state: 'failed', failureCode: 'queue-closed' }
        }
      }),
      date: '2026-10-30'
    })

    expect(document.news.notes.macroEmpty).toBe('calendar-catch-up-failed')
    expect(document.news.notes.macroEmpty).not.toBe('calendar-collect-failed')
  })

  it('gives a catch-up whose outcome is unknown its own reason, not a failed collection', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        calendar: { state: 'available', events: [] },
        calendarFreshness: {
          state: 'available',
          lastCollectedAt: '2026-10-28T06:27:00.000Z',
          catchUp: { state: 'unknown', failureCode: 'catch-up-verdict-invalid' }
        }
      }),
      date: '2026-10-30'
    })

    expect(document.news.notes.macroEmpty).toBe('calendar-catch-up-unknown')
    expect(document.news.notes.macroEmpty).not.toBe('calendar-collect-failed')
    expect(document.news.notes.macroEmpty).not.toBe('past-24h-no-high-impact-release')
  })

  // 用户 2026-11-16（第三次同类）：读数可用且新鲜时，不许因为某一路失败就把空栏写成
  // 「最近一次日历采集失败」。这不是「没有」被写成「读不到」，而是「空窗」被写成「故障」。
  it('never blames a collection failure when the reading is usable and fresh', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        calendar: { state: 'available', events: [] },
        calendarFreshness: {
          state: 'available',
          lastCollectedAt: '2026-10-30T00:00:00.000Z',
          catchUp: { state: 'failed', failureCode: 'some-other-feed-failed' }
        }
      }),
      date: '2026-10-30'
    })

    // 夹具：asOf 00:30，最后一次成功 00:00 —— 读数新鲜、窗口里一条事件都没有，所以是 A 不是 B。
    expect(document.news.notes.macroEmpty).toBe('past-24h-no-release')
    expect(document.news.notes.macroEmpty).not.toBe('calendar-collect-failed')
  })

  it('separates "no release at all" from "releases filtered by importance"', () => {
    const fresh = { state: 'available' as const, lastCollectedAt: '2026-10-30T00:00:00.000Z', catchUp: { state: 'skipped' as const } }
    const nothing = buildDailyBriefingDocument({
      packet: packet({ calendar: { state: 'available', events: [] }, calendarFreshness: fresh }),
      date: '2026-10-30'
    })
    // 窗口里一条事件都没有 → A；说「没有高影响」等于暗示「有低影响被筛掉了」。
    expect(nothing.news.notes.macroEmpty).toBe('past-24h-no-release')
    expect(nothing.news.notes.macroEmptyHours).toBeUndefined()

    const filtered = buildDailyBriefingDocument({
      packet: packet({
        calendar: {
          state: 'available',
          events: [{
            eventKey: 'US.LOW', title: 'low-impact release', scheduledAt: '2026-10-29T12:00:00.000Z',
            importance: 'medium', lifecycleState: 'released', category: 'economic-indicator',
            surprise: { direction: 'consensus-unavailable' }
          }]
        },
        calendarFreshness: fresh
      }),
      date: '2026-10-30'
    })
    // 有发布、但都被重要性筛掉 → B。
    expect(filtered.news.notes.macroEmpty).toBe('past-24h-no-high-impact-release')
  })

  it('records when the run read the world, and that the window did not move with it', () => {
    // 用户 2026-11-05 定：读数用运行时刻，窗口仍按截止。文档必须同时记住这两个时刻，
    // 否则"这一版读到哪一刻"和"统计到哪一刻"又会被混成一句。
    const document = buildDailyBriefingDocument({
      packet: packet({
        asOf: '2026-10-30T04:20:00.000Z',
        windowStart: '2026-10-29T00:00:00.000Z',
        windowEnd: '2026-10-30T00:00:00.000Z'
      }),
      date: '2026-10-30'
    })
    expect(document.edition.generatedAt).toBe('2026-10-30T04:20:00.000Z')
    // 读数时刻叫 `readAt`，不叫 `dataAsOf`：后者在本仓的旧口径里指统计截止，不许一名两义。
    expect(document.edition.readAt).toBe('2026-10-30T04:20:00.000Z')
    expect(document.edition.dataAsOf).toBeUndefined()
    expect(document.edition.generatedAs).toBe('2026-10-30T04:20:00.000Z')
    // 运行时刻晚于截止 → 这一版是补跑。
    expect(document.edition.isBackfill).toBe(true)
    // 窗口与名义截止都不动。
    expect(document.edition.windowEnd).toBe('2026-10-30T00:00:00.000Z')
    expect(document.edition.periodTime).toBe('2026-10-30T00:00:00.000Z')
  })

  it('does not stamp a punctual run as a backfill', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        asOf: '2026-10-30T00:00:20.000Z',
        windowStart: '2026-10-29T00:00:00.000Z',
        windowEnd: '2026-10-30T00:00:00.000Z'
      }),
      date: '2026-10-30'
    })
    // 准点是"截止后几秒起跑"，不是补跑：多写一个补跑标记会让每一版都多一句说明。
    expect(document.edition.isBackfill).toBeUndefined()
    expect(document.edition.readAt).toBe('2026-10-30T00:00:20.000Z')
  })

  it('keeps high-impact events whose actuals never arrived on the page (A0.12)', () => {
    // 用户 2026-11-05 报的那一版：窗口内 9 条高影响事件，到冻结那一刻一条实际值都没回补。
    // 事件优先：它们照样是候选、照样进正文，缺的只是值那一格；空态那句「没有」根本不该出现。
    const events = Array.from({ length: 9 }, (_, index) => ({
      eventKey: `EV.${index}`,
      title: `Event ${index}`,
      scheduledAt: new Date(Date.parse(windowStart) + (index + 1) * 2 * 3_600_000).toISOString(),
      importance: 'high' as const,
      lifecycleState: 'scheduled' as const,
      category: 'economic-indicator' as const,
      surprise: { direction: 'consensus-unavailable' as const }
    }))
    const document = buildDailyBriefingDocument({
      packet: packet({
        calendar: { state: 'available', events },
        calendarFreshness: { state: 'available', lastCollectedAt: '2026-10-30T00:00:00.000Z', catchUp: { state: 'skipped' } }
      }),
      date: '2026-10-30'
    })

    // 九条都在候选里（页面按上限取前四条，其余留在候选表备查）。
    expect(document.news.macroCandidates).toHaveLength(9)
    expect(document.news.macro.length).toBeGreaterThan(0)
    // 总数与缺值数一起写：句子念得出"共几条、其中几条没拿到"。
    expect(document.news.notes.macroHighImpactCount).toBe(9)
    // 正文不编数值。
    expect(document.news.macro.every((item) => item.actual === undefined)).toBe(true)
    // 也没有"没有事件"那句话——事件在。
    expect(document.news.notes.macroEmpty).toBeUndefined()
  })

  it('keeps the plain "nothing" sentence when the window really had no high-impact event', () => {
    // 反向：窗口里只有低影响事件时，仍然是"一条高影响都没有"，不许被上一档顶掉。
    const events = [{
      eventKey: 'EV.LOW', title: 'Low', scheduledAt: '2026-10-29T12:30:00.000Z', importance: 'medium' as const,
      lifecycleState: 'scheduled' as const, category: 'economic-indicator' as const,
      surprise: { direction: 'consensus-unavailable' as const }
    }]
    const document = buildDailyBriefingDocument({
      packet: packet({
        calendar: { state: 'available', events },
        calendarFreshness: { state: 'available', lastCollectedAt: '2026-10-30T00:00:00.000Z', catchUp: { state: 'skipped' } }
      }),
      date: '2026-10-30'
    })
    expect(document.news.notes.macroEmpty).toBe('past-24h-no-high-impact-release')
    // 窗口里连高影响事件都没有：总数不写，正文里也没有任何一句话。
    expect(document.news.notes.macroHighImpactCount).toBeUndefined()
  })

  it('keeps a cancelled event on the page and marks it, without inventing a value (A0.12)', () => {
    // 取消的事件照常显示并标「已取消」（`02` v2.125）：那天原定有一场、后来取消了，这是真实的
    // 排期变化，藏起来读者会以为数据漏了。它没有值，所以值格不渲染，也不进分析素材。
    const events = [{
      eventKey: 'EV.CANCELLED', title: 'Cancelled release', scheduledAt: '2026-10-29T12:30:00.000Z',
      importance: 'high' as const, lifecycleState: 'cancelled' as const, category: 'economic-indicator' as const,
      surprise: { direction: 'consensus-unavailable' as const }
    }]
    const document = buildDailyBriefingDocument({
      packet: packet({
        calendar: { state: 'available', events },
        calendarFreshness: { state: 'available', lastCollectedAt: '2026-10-30T00:00:00.000Z', catchUp: { state: 'skipped' } }
      }),
      date: '2026-10-30'
    })

    // 行在、标记在、计入条数；「没有已发布的高影响事件」那句不出现（它是事实，不是"没有"）。
    expect(document.news.macro).toHaveLength(1)
    expect(document.news.macro[0]).toMatchObject({ eventKey: 'EV.CANCELLED', lifecycleState: 'cancelled' })
    expect(document.news.macro[0]?.actual).toBeUndefined()
    expect(document.news.notes.macroHighImpactCount).toBe(1)
    expect(document.news.notes.macroEmpty).toBeUndefined()
    // 分析素材里没有它：取消是"不会有了"，不是"我们没拿到"，模型更不该拿它讲故事。
    expect(selectMacroAnalysisCandidates(document.news.macroCandidates ?? [])).toHaveLength(0)
  })

  it('freezes which news sources were silent or failing (v2.167)', () => {
    // 右列只读文档，所以来源状态必须冻在文档里；两件事分两个 state，永不共用一句话。
    const document = buildDailyBriefingDocument({
      packet: packet({
        newsSources: [
          { sourceId: 'coindesk-rss', name: 'CoinDesk RSS', state: 'silent' as const, lastNewItemAt: '2026-10-29T01:30:00.000Z', silentHours: 25 },
          { sourceId: 'cryptopanic', name: 'CryptoPanic', state: 'failed' as const, consecutiveFailures: 3 }
        ]
      }),
      date: '2026-10-30'
    })
    expect(document.news.sources).toHaveLength(2)
    expect(document.news.sources?.[0]).toMatchObject({ sourceId: 'coindesk-rss', state: 'silent', lastNewItemAt: '2026-10-29T01:30:00.000Z', silentHours: 25 })
    expect(document.news.sources?.[1]).toMatchObject({ sourceId: 'cryptopanic', state: 'failed', consecutiveFailures: 3 })
  })

  it('writes no source list when every source was fine', () => {
    // 正常的源不进文档：没有条目就是没有，不是"缺了什么"。
    const document = buildDailyBriefingDocument({ packet: packet({}), date: '2026-10-30' })
    expect(document.news.sources).toBeUndefined()
  })

  it('does not let stale or unavailable readings look available', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        readings: {
          fearGreed: { ...fearGreed, observedAt: '2026-10-28T00:00:00.000Z' },
          funding: { state: 'empty', asOf },
          capital: { state: 'unavailable', failureCode: 'capital-conditions-query-unavailable' }
        }
      }),
      date: '2026-10-30'
    })
    expect(document.status.readings[0]?.state).toBe('stale')
    expect(document.status.readings[1]?.state).toBe('unavailable')
    expect(document.status.readings[2]?.state).toBe('unavailable')
    expect(document.status.readingsAvailable).toBe(1)
  })


  it('admits leverage only when open interest or funding moved past the threshold', () => {
    const flat = buildDailyBriefingDocument({ packet: packet({ positioning: positioning(1.2, 0.4) }), date: '2026-10-30' })
    expect(flat.data.leverage?.materiality).toMatchObject({ material: false, reasonCode: 'no-material-change' })
    // A quiet block is still shown: the threshold decides emphasis, not presence.
    expect(flat.data.leverage?.visibility).toBe('shown')

    const moved = buildDailyBriefingDocument({ packet: packet({ positioning: positioning(12.4, -8.1) }), date: '2026-10-30' })
    expect(moved.data.leverage?.materiality).toMatchObject({ material: true, reasonCode: 'open-interest-shift' })
    expect(moved.data.leverage?.visibility).toBe('shown')

    const extremeFunding = buildDailyBriefingDocument({
      packet: packet({
        positioning: positioning(0.4, 0.5),
        readings: {
          fearGreed: fearGreed,
          capital,
          funding: {
            state: 'available', asOf,
            btc: [{ observedAt: '2026-10-29T08:00:00.000Z', ratePercent: 0.008 }, { observedAt: '2026-10-30T00:00:00.000Z', ratePercent: 0.061 }],
            eth: [{ observedAt: '2026-10-29T08:00:00.000Z', ratePercent: 0.006 }, { observedAt: '2026-10-30T00:00:00.000Z', ratePercent: 0.058 }]
          }
        }
      }),
      date: '2026-10-30'
    })
    expect(extremeFunding.data.leverage?.materiality).toMatchObject({ material: true, reasonCode: 'funding-extreme' })
  })

  it('admits the rate path only on a probability shift, an imminent meeting or a changed outcome', () => {
    const unchanged = buildDailyBriefingDocument({ packet: packet({ policyPath: policyPath(60) }), date: '2026-10-30' })
    expect(unchanged.data.policyPath?.materiality).toMatchObject({ material: false })
    expect(unchanged.data.policyPath?.visibility).toBe('shown')

    const previous = buildDailyBriefingDocument({ packet: packet({ policyPath: policyPath(45) }), date: '2026-10-29' })
    const shifted = buildDailyBriefingDocument({ packet: packet({ policyPath: policyPath(76) }), date: '2026-10-30', previous })
    expect(shifted.data.policyPath?.probabilityChangePp).toBe(31)
    expect(shifted.data.policyPath?.materiality).toMatchObject({ material: true, reasonCode: 'policy-probability-shift' })

    const imminent = buildDailyBriefingDocument({
      packet: packet({ policyPath: policyPath(60, { meetingDate: '2026-11-03' }) }),
      date: '2026-10-30'
    })
    expect(imminent.data.policyPath?.materiality).toMatchObject({ material: true, reasonCode: 'policy-meeting-imminent' })

    const previousOutcome = buildDailyBriefingDocument({ packet: packet({ policyPath: policyPath(60, { outcome: 'hike-25' }) }), date: '2026-10-29' })
    const changedOutcome = buildDailyBriefingDocument({
      packet: packet({ policyPath: policyPath(60, { outcome: 'no-change' }) }),
      date: '2026-10-30',
      previous: previousOutcome
    })
    expect(changedOutcome.data.policyPath?.materiality).toMatchObject({ material: true, reasonCode: 'policy-path-change' })
  })

  it('floors the largest surprise, then the latest release, among high-impact events', () => {
    const document = buildDailyBriefingDocument({ packet: packet(), date: '2026-10-30' })
    const cpi = document.news.macro[0]!
    expect(selectMacroFloorItem([])).toBeUndefined()
    expect(selectMacroFloorItem([{ ...cpi, importance: 'medium' }])).toBeUndefined()
    const largerOlder = { ...cpi, eventKey: 'US.OLDER', scheduledAt: '2026-10-29T10:00:00.000Z', surprise: { direction: 'miss' as const, value: 0.6, unit: 'pp' as const } }
    const smallerNewer = { ...cpi, eventKey: 'US.NEWER', scheduledAt: '2026-10-29T18:00:00.000Z', surprise: { direction: 'beat' as const, value: 0.1, unit: 'pp' as const } }
    const latest = { ...cpi, eventKey: 'US.LATEST', scheduledAt: '2026-10-29T20:00:00.000Z', surprise: { direction: 'beat' as const, value: 0.1, unit: 'pp' as const } }
    expect(selectMacroFloorItem([smallerNewer, largerOlder])?.eventKey).toBe('US.OLDER')
    expect(selectMacroFloorItem([smallerNewer, latest])?.eventKey).toBe('US.LATEST')
  })

  /**
   * The three facts schema 10 added to the document.
   *
   * All three were already in the packet and were dropped by this builder, so none of them is new
   * collection: the policy venue prices five buckets, the open interest read returns a series, and the
   * cross-asset snapshot carries a return curve. What these cases pin is that the edition now keeps
   * them, in the shape the data region draws, and that an edition without them is still a document.
   */
  describe('the stored data behind the drawings', () => {
    it('keeps all five priced buckets beside the lead probability', () => {
      const document = buildDailyBriefingDocument({
        packet: packet({
          policyPath: policyPath(77.5, {
            distribution: { 'no-change': 0.205, 'hike-25': 0.775, 'hike-50-plus': 0.015, 'cut-25': 0.004, 'cut-50-plus': 0.001 }
          })
        }),
        date: '2026-10-30'
      })

      const distribution = document.data.policyPath?.distribution
      expect(Object.keys(distribution ?? {}).sort()).toEqual(['cut-25', 'cut-50-plus', 'hike-25', 'hike-50-plus', 'no-change'])
      // Normalized to one so the dial's three arcs can be shares of it without a second division.
      expect(Object.values(distribution ?? {}).reduce((sum, share) => sum + share, 0)).toBeCloseTo(1, 6)
      expect(distribution?.['hike-25']).toBeCloseTo(0.775, 6)
      // The lead probability is unchanged: the distribution is beside it, not instead of it.
      expect(document.data.policyPath?.probability).toBe(77.5)

      // A venue that priced only the lead outcome is not given four invented buckets.
      const partial = buildDailyBriefingDocument({ packet: packet({ policyPath: policyPath(77.5) }), date: '2026-10-30' })
      expect(partial.data.policyPath).not.toHaveProperty('distribution')
      expect(partial.data.policyPath?.probability).toBe(77.5)
    })

    it('never stores a dial share that contradicts the printed probability', () => {
      const outcome = 'hike-25' as const
      const fixture = (distribution: Readonly<Record<typeof outcome | 'no-change' | 'hike-50-plus' | 'cut-25' | 'cut-50-plus', number>>) =>
        buildDailyBriefingDocument({ packet: packet({ policyPath: policyPath(77.5, { distribution }) }), date: '2026-10-30' })

      // The ordinary case: the venue's five buckets overshoot one by two tenths of a percent. After
      // normalization the lead bucket is 77.35% against a printed 77.5% — one number, not two.
      const overround = fixture({ 'no-change': 0.205, 'hike-25': 0.775, 'hike-50-plus': 0.015, 'cut-25': 0.005, 'cut-50-plus': 0.002 })
      expect(overround.data.policyPath?.distribution?.[outcome]).toBeCloseTo(0.7735, 3)
      expect(Math.abs((overround.data.policyPath?.distribution?.[outcome] ?? 0) * 100 - 77.5)).toBeLessThanOrEqual(0.5)

      // A payload whose buckets do not add up enough to be trusted with a dial. Normalizing would
      // move the lead bucket to 85.2% while the card prints 77.5% — two odds for one fact — so the
      // distribution is not stored and the card falls back to two segments.
      const inconsistent = fixture({ 'no-change': 0.10, 'hike-25': 0.775, 'hike-50-plus': 0.015, 'cut-25': 0.01, 'cut-50-plus': 0.01 })
      expect(inconsistent.data.policyPath).not.toHaveProperty('distribution')
      expect(inconsistent.data.policyPath?.probability).toBe(77.5)
      // Dropping it leaves a trace: a two-segment dial in three months must be answerable.
      expect(inconsistent.provenance.dataAudit).toEqual([{ field: 'policyPath.distribution', reason: 'inconsistent-totals' }])
      expect(overround.provenance.dataAudit).toBeUndefined()

      // An unpublished distribution is an absence, not a decision — nothing to audit.
      const absent = buildDailyBriefingDocument({ packet: packet({ policyPath: policyPath(77.5) }), date: '2026-10-30' })
      expect(absent.provenance.dataAudit).toBeUndefined()

      // Whatever survives must satisfy the invariant, checked rather than assumed.
      for (const document of [overround, inconsistent]) {
        const share = document.data.policyPath?.distribution?.[outcome]
        if (share === undefined) continue
        expect(Math.abs(share * 100 - (document.data.policyPath?.probability ?? 0))).toBeLessThanOrEqual(0.5)
      }
    })

    it('keeps each positioning series, thinned, ending on the amount printed beside it', () => {
      // Fifteen-minute buckets across the whole window: the read this edition asked for.
      const readings = (offset: number) => Array.from({ length: 97 }, (_, index) => ({
        observedAt: new Date(Date.parse(windowStart) + index * 900_000).toISOString(),
        notionalUsd: offset + index * 1_000_000
      }))
      const document = buildDailyBriefingDocument({
        packet: packet({
          positioning: {
            state: 'available', asOf, window: '24h',
            btc: readings(7_000_000_000), eth: readings(4_000_000_000),
            change: { btc: { h24Pct: 3.5 }, eth: { h24Pct: -1.2 } }
          } as unknown as NonNullable<DailyBriefingFactPacket['positioning']>
        }),
        date: '2026-10-30'
      })

      const btc = document.data.leverage?.btc
      expect(btc?.series).toHaveLength(24)
      // The card's amount and the end of its line are the same reading.
      expect(btc?.series?.at(-1)?.value).toBe(btc?.openInterestUsd)
      expect(btc?.series?.at(-1)?.at).toBe(readings(0).at(-1)?.observedAt)
      expect(document.data.leverage?.eth.series).toHaveLength(24)

      // A read with a single point keeps the amount and states no series; a failed read is a different
      // state entirely. Folding the two into one absence is what the card cannot tell apart.
      const single = buildDailyBriefingDocument({ packet: packet({ positioning: positioning(3.5, 1.2) }), date: '2026-10-30' })
      expect(single.data.leverage?.state).toBe('available')
      expect(single.data.leverage?.btc.openInterestUsd).toBe(1_200_000_000)
      expect(single.data.leverage?.btc).not.toHaveProperty('series')
    })

    it('states the window amplitude on the three readings with continuous bars, and on nothing else', () => {
      const coverage = { count: 289, expectedCount: 289, complete: true }
      const extremes = { high: 10_800, low: 10_100, anchor: 10_400 }
      const document = buildDailyBriefingDocument({
        packet: packet({
          market: {
            crossAsset: {
              analysisEnd: '2026-10-30T00:25:00.000Z',
              closedReturns: {
                btc: { '24h': { state: 'available', value: 3.8 } },
                eth: { '24h': { state: 'available', value: -1.18 } },
                index: { '24h': { state: 'available', value: 0.82 } }
              },
              indexSource: 'real',
              extremes: { btc: extremes, eth: extremes, index: extremes, dxy: null, gold: null },
              historyCoverage: { btc: coverage, eth: coverage, index: coverage, dxy: coverage, gold: coverage }
            } as unknown as CrossAssetSnapshot,
            macroMarket: packet().market.macroMarket,
            macroRates: packet().market.macroRates
          }
        }),
        date: '2026-10-30'
      })

      // (10 800 − 10 100) / 10 400 × 100, with the close the curve is also divided by.
      expect(document.schemaVersion).toBe(dailyBriefingPolicy.schemaVersion)
      for (const id of ['btc', 'eth', 'index'] as const) {
        expect(document.data.market.find((row) => row.id === id)?.amplitude)
          .toEqual({ percent: 6.73, high: 10_800, low: 10_100, anchor: 10_400 })
      }
      // DXY, gold and the ten-year carry no continuous series: they are not given a field at all, so
      // nothing downstream can show an amplitude for them.
      for (const id of ['dxy', 'gold', 'us10y', 'us10y-real', 'breakeven'] as const) {
        const row = document.data.market.find((entry) => entry.id === id)!
        expect(row).not.toHaveProperty('amplitude')
        expect(row).not.toHaveProperty('amplitudeReason')
      }
    })

    it('withholds the Nasdaq amplitude on a proxy day rather than attributing it to the index', () => {
      const coverage = { count: 289, expectedCount: 289, complete: true }
      const extremes = { high: 10_800, low: 10_100, anchor: 10_400 }
      const build = (indexSource: 'real' | 'proxy') => buildDailyBriefingDocument({
        packet: packet({
          market: {
            crossAsset: {
              analysisEnd: '2026-10-30T00:25:00.000Z', indexSource,
              closedReturns: { btc: { '24h': { state: 'available', value: 3.8 } }, eth: { '24h': { state: 'available', value: -1 } }, index: { '24h': { state: 'available', value: 0.8 } } },
              extremes: { btc: extremes, eth: extremes, index: extremes },
              historyCoverage: { btc: coverage, eth: coverage, index: coverage }
            } as unknown as CrossAssetSnapshot,
            macroMarket: packet().market.macroMarket,
            macroRates: packet().market.macroRates
          }
        }),
        date: '2026-10-30'
      })

      // The index leg answered with the tokenised proxy: that amplitude belongs to the proxy, and the
      // row has no marker to carry it beside, so the number is withheld rather than mis-attributed.
      const proxied = build('proxy').data.market.find((row) => row.id === 'index')!
      expect(proxied).not.toHaveProperty('amplitude')
      expect(proxied).not.toHaveProperty('amplitudeReason')
      // BTC and ETH are unaffected: their bars are their own.
      expect(build('proxy').data.market.find((row) => row.id === 'btc')?.amplitude?.percent).toBe(6.73)
      // On a real-index day the row states it.
      expect(build('real').data.market.find((row) => row.id === 'index')?.amplitude?.percent).toBe(6.73)
    })

    it('withholds the amplitude on an incomplete window and says how incomplete', () => {
      const complete = { count: 289, expectedCount: 289, complete: true }
      const partial = { count: 231, expectedCount: 289, complete: false }
      const document = buildDailyBriefingDocument({
        packet: packet({
          market: {
            crossAsset: {
              analysisEnd: '2026-10-30T00:25:00.000Z',
              closedReturns: { btc: { '24h': { state: 'available', value: 3.8 } }, eth: { '24h': { state: 'available', value: -1 } }, index: { '24h': { state: 'available', value: 0.8 } } },
              indexSource: 'real',
              extremes: { btc: { high: 10_800, low: 10_100, anchor: 10_400 }, eth: null, index: null },
              historyCoverage: { btc: partial, eth: complete, index: complete }
            } as unknown as CrossAssetSnapshot,
            macroMarket: packet().market.macroMarket,
            macroRates: packet().market.macroRates
          }
        }),
        date: '2026-10-30'
      })

      const btc = document.data.market.find((row) => row.id === 'btc')!
      // A hole can hide the real high, so the number is withheld rather than understated — and the
      // counts travel with the reason so a later reader can see which window it was.
      expect(btc.amplitude).toBeUndefined()
      expect(btc.amplitudeReason).toBe('partial-bars')
      expect(btc.amplitudeCoverage).toEqual({ count: 231, expectedCount: 289 })
      // Full coverage but no anchored pair: no denominator, no number.
      const eth = document.data.market.find((row) => row.id === 'eth')!
      expect(eth.amplitudeReason).toBe('no-anchor')
    })

    it('keeps the price curve on the two cards that draw one, starting at the window and at zero', () => {
      const curve = Array.from({ length: 289 }, (_, index) => ({
        at: new Date(Date.parse(windowStart) + index * 300_000).toISOString(),
        returnPercent: index / 10
      }))
      const document = buildDailyBriefingDocument({
        packet: packet({
          market: {
            crossAsset: {
              analysisEnd: '2026-10-30T00:25:00.000Z',
              closedReturns: {
                btc: { '24h': { state: 'available', value: 28.8 } },
                eth: { '24h': { state: 'available', value: -1.18 } },
                index: { '24h': { state: 'available', value: 0.82 } }
              },
              curves: { btc: curve, eth: curve, index: curve }
            } as unknown as CrossAssetSnapshot,
            macroMarket: packet().market.macroMarket,
            macroRates: packet().market.macroRates
          }
        }),
        date: '2026-10-30'
      })

      expect(document.schemaVersion).toBe(dailyBriefingPolicy.schemaVersion)
      const btc = document.data.market.find((row) => row.id === 'btc')
      const points = btc?.curve?.[0] ?? []
      expect(btc?.curve).toHaveLength(1)
      expect(points.length).toBeLessThanOrEqual(48)
      expect(points[0]?.at).toBe(windowStart)
      expect(points[0]?.returnPercent).toBeCloseTo(0, 2)
      expect(document.data.market.find((row) => row.id === 'eth')?.curve).toHaveLength(1)
      // The index row has no plot beside it, so it is not given a line nobody draws.
      expect(document.data.market.find((row) => row.id === 'index')).not.toHaveProperty('curve')

      // Schemas 9 and older simply have no such field; reading one is not an error.
      const legacy = buildDailyBriefingDocument({ packet: packet(), date: '2026-10-30' })
      expect(legacy.data.market.find((row) => row.id === 'btc')?.curveReason).toBe('no-snapshot')
    })
  })
})

describe('the level behind the percentage', () => {
  it('records the close the window ended on, and which leg answered the index', () => {
    const document = buildDailyBriefingDocument({
      packet: packet({
        market: {
          crossAsset: {
            analysisEnd: '2026-10-30T00:25:00.000Z',
            indexSource: 'proxy',
            closedReturns: {
              btc: { '24h': { state: 'available', value: 3.8 } },
              eth: { '24h': { state: 'available', value: -1 } },
              index: { '24h': { state: 'available', value: 0.8 } }
            },
            lastClosed: {
              btc: { at: '2026-10-30T00:20:00.000Z', close: '110432.1' },
              eth: { at: '2026-10-30T00:20:00.000Z', close: '3840.55' },
              index: { at: '2026-10-30T00:20:00.000Z', close: '21348.7' }
            }
          } as unknown as CrossAssetSnapshot,
          macroMarket: packet().market.macroMarket,
          macroRates: packet().market.macroRates
        }
      }),
      date: '2026-10-30'
    })

    // A percentage without its base says nothing: the level travels with it, and its instant.
    expect(document.data.market.find((row) => row.id === 'btc')?.close).toEqual({ value: 110432.1, at: '2026-10-30T00:20:00.000Z' })
    expect(document.data.market.find((row) => row.id === 'eth')?.close?.value).toBe(3840.55)
    // The index row states which leg answered, so a proxy's move is never read as the index's.
    expect(document.data.market.find((row) => row.id === 'index')?.indexSource).toBe('proxy')
    // A macro row is not a cross-asset leg: it carries neither field.
    expect(document.data.market.find((row) => row.id === 'dxy')).not.toHaveProperty('close')
    expect(document.data.market.find((row) => row.id === 'dxy')).not.toHaveProperty('indexSource')
    // No closed bar at the cutoff is an absence, never a zero level.
    const noBar = buildDailyBriefingDocument({ packet: packet(), date: '2026-10-30' })
    expect(noBar.data.market.find((row) => row.id === 'btc')).not.toHaveProperty('close')
  })
})

describe('近 20 个采样日的分位与极值标记（用户 2026-11-30）', () => {
  /** 2026-10-01 起第 index 天——都早于本期截止；利率窗口本来就是每个交易日一根收盘。 */
  const day = (index: number): string => new Date(Date.UTC(2026, 9, 1 + index)).toISOString().slice(0, 10)
  /** 把 10Y 那一格的窗口换成给定的收盘序列（旧到新，最后一个是最新）。 */
  const withRateWindow = (values: readonly number[]) => {
    const base = packet()
    const rates = base.market.macroRates as unknown as { readings: Array<Record<string, unknown>> }
    return {
      ...base,
      market: {
        ...base.market,
        macroRates: {
          ...rates,
          readings: rates.readings.map((reading) => (reading.metricKey === 'US_10Y_YIELD'
            ? { ...reading, window: values.map((value, index) => ({ period: day(index), value })) }
            : reading))
        }
      }
    } as unknown as ReturnType<typeof packet>
  }
  const rateRow = (document: ReturnType<typeof buildDailyBriefingDocument>) =>
    document.data.market.find((row) => row.id === 'us10y')!

  it('最新一笔排在最高：95 分位 → 有 unit/samples/value/from/to，并带高位标记', () => {
    const row = rateRow(buildDailyBriefingDocument({ packet: withRateWindow(Array.from({ length: 20 }, (_, index) => index + 1)), date: '2026-10-30' }))
    expect(row.percentile).toEqual({ unit: 'trading-day', samples: 20, value: 95, from: day(0), to: day(19) })
    expect(row.extreme).toBe('high')
  })

  it('最新一笔排在最低：5 分位 → 低位标记', () => {
    // 最新一笔是 1，样本里只有 0 严格低于它 → 1/20 = 5%（低位）。
    const values = [0, ...Array.from({ length: 18 }, (_, index) => index + 2), 1]
    const row = rateRow(buildDailyBriefingDocument({ packet: withRateWindow(values), date: '2026-10-30' }))
    expect(row.percentile?.value).toBe(5)
    expect(row.extreme).toBe('low')
  })

  it('排在正中间：有分位、没有标记（不极值时版面上什么都不出现）', () => {
    const values = Array.from({ length: 20 }, (_, index) => index + 1)
    values[19] = 10.5
    const row = rateRow(buildDailyBriefingDocument({ packet: withRateWindow(values), date: '2026-10-30' }))
    expect(row.percentile).toBeDefined()
    expect(row.extreme).toBeUndefined()
  })

  it('只有 19 个采样日：文档里**没有** percentile / extreme 字段（不是空值、不是 0）', () => {
    const row = rateRow(buildDailyBriefingDocument({ packet: withRateWindow(Array.from({ length: 19 }, (_, index) => index + 1)), date: '2026-10-30' }))
    expect('percentile' in row).toBe(false)
    expect('extreme' in row).toBe(false)
  })

  it('断档 3 天、只剩 17 个有收盘的日：仍然没有分位（不拿前值补齐）', () => {
    const row = rateRow(buildDailyBriefingDocument({ packet: withRateWindow(Array.from({ length: 17 }, (_, index) => index + 1)), date: '2026-10-30' }))
    expect('percentile' in row).toBe(false)
  })

  it('极值那天这一行升 must（规则），非极值那天原分级不动', () => {
    const baseline = rateRow(buildDailyBriefingDocument({ packet: packet(), date: '2026-10-30' }))
    const values = Array.from({ length: 20 }, (_, index) => index + 1)
    const high = rateRow(buildDailyBriefingDocument({ packet: withRateWindow(values), date: '2026-10-30' }))
    expect(high.extreme).toBe('high')
    expect(high.importance).toMatchObject({ tier: 'must', source: 'rule', reasonCode: 'extreme' })

    const middle = values.slice()
    middle[19] = 10.5
    const plain = rateRow(buildDailyBriefingDocument({ packet: withRateWindow(middle), date: '2026-10-30' }))
    expect(plain.extreme).toBeUndefined()
    // 没有极值就没有升档：分级与没有日收盘序列时逐字一致。
    expect(plain.importance).toEqual(baseline.importance)
  })

  it('资金费率不参与分位：即使读口带回了 UTC 日收盘，文档里也没有 percentile（那块不渲染标记）', () => {
    // 「持仓与费率」不画标记；算了分位、升了 must，正文就会提一个版面上找不到的签。
    const base = packet()
    const funding = base.readings.funding
    if (funding.state !== 'available') throw new Error('fixture must be available')
    const series = (values: readonly number[]) => ({
      unit: 'utc-day' as const, samples: values.length,
      points: values.map((close, index) => ({ day: day(index), close }))
    })
    const values = Array.from({ length: 20 }, (_, index) => index + 1)
    const document = buildDailyBriefingDocument({
      packet: { ...base, readings: { ...base.readings, funding: { ...funding, dailyCloses: { btc: series(values), eth: series(values) } } } },
      date: '2026-10-30'
    })
    const row = document.data.funds.find((entry) => entry.id === 'funding-btc')!
    expect('percentile' in row).toBe(false)
    expect('extreme' in row).toBe(false)
  })
})
