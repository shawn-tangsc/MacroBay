import { describe, expect, it, vi } from 'vitest'

import type { JobRuntime } from '@platform/jobs'
import type { IntelligenceModule } from '../intelligenceModule'
import type { CrossAssetOps, MacroCalendarOps } from '../agent-capabilities/operationFacades'

import { marketIntelligenceProductManifest } from '../../../product.manifest'
import { intelligenceAgentCapabilities } from '../agent-capabilities/capabilityCatalog'
import {
  MARKET_ANALYSIS_CROSS_ASSET_INSTRUMENTS,
  formatMarketAnalysisDataAccessAcceptanceMarker
} from '../../../contracts/marketAnalysisContracts'
import { MARKET_INTELLIGENCE_QUERY_CAVEATS } from '../../../contracts/intelligenceQueryContracts'
import { MARKET_ANALYSIS_CONTEXT_FACT_BUDGET } from '../analysis/analysisContextPolicy'
import { MARKET_ANALYSIS_CONTEXT_CAVEATS } from '../../../contracts/marketAnalysisContracts'
import { macroRatesSnapshotPublicPolicy } from '../../../contracts/macro/macroRatesSnapshotContracts'
import { macroMarketSnapshotPublicPolicy } from '../../../contracts/macro/macroMarketSnapshotContracts'
import type { MacroMarketSnapshot } from '../macro-market/macroMarketSnapshotQuery'
import type { MacroRatesSnapshot } from '../macro-rates/macroRatesSnapshotQuery'
import {
  buildMarketAnalysisDomainAccessMatrix,
  buildMarketAnalysisContext,
  compareMarketAnalysisAgentToolRegistration,
  formatMarketAnalysisContextAcceptanceMarker,
  formatMarketAnalysisDataAccessHarness,
  listMarketAnalysisSourceAccess,
  resolveMacroActual
} from './marketAnalysisContextQuery'
import type { MarketAnalysisDomainObservation } from './marketAnalysisContextProjection'
import { resolveTriggerFocus } from '../analysis/analysisTriggerFocus'
import { computeSnapshotChange } from '../analysis/snapshotChange'
import { registerIntelligenceAgentToolHandlers } from '../agent-capabilities/handlerRegistry'
import {
  marketCalendarPublicPolicy,
  type MarketCalendarEvent,
  type MarketCalendarPage
} from '../../../contracts/macro/marketCalendarQueryContracts'
import {
  macroCalendarOfficialSourceRegistry,
} from '../macro-calendar/macroCalendarOfficialSourceRegistry'
import type { MacroEconomicCalendarEventView } from '../../../contracts/macro/economicCalendarQueryContracts'
import type { CrossAssetSnapshot } from '../../../contracts/crossAssetObservationContracts'
import type { FearGreedSnapshotResult, FundingRateHistoryResult, MarketIntelligenceQueryResult, MarketIntelligenceQueryType, SourceCoverageAsOf } from '../../../contracts/intelligenceQueryContracts'
import type { CapitalConditionsSnapshotResult } from '../../../contracts/capitalConditionsQueryTypes'

/**
 * 按真实签名收窄的空端口：注册期不需要任何方法，真被调用就抛。
 * 类型上是完整端口，所以不是用 `as never` 把判断瞒过去。
 */
function unusedOps<T extends object>(): T {
  return new Proxy({}, { get: () => () => { throw new Error('port-not-used-in-this-test') } }) as T
}
function unusedPort<T>(): T {
  return new Proxy({}, { get: () => { throw new Error('port-not-used-in-this-test') } }) as T
}

const AS_OF = '2026-09-25T08:30:00.000Z'

const SERIES = macroMarketSnapshotPublicPolicy.series

/** A dollar/gold reading shaped like the one `createMacroMarketSnapshotQuery` returns. */
function macroMarketReading(seriesId: string, overrides: Partial<{ level: number; atMs: number; synthetic: true }> = {}) {
  return {
    seriesId,
    level: seriesId === SERIES.gold ? 4100.5 : 102.24,
    // The synthesis is the series this product computes; the licensed index is `dxy-real`.
    ...(seriesId === SERIES.dollarIndex ? { synthetic: true as const, level: 101.42 } : {}),
    atMs: Date.parse(AS_OF),
    returns: { '15m': 0.1, '1h': 0.2, '24h': 0.4, '7d': 0.3 },
    ...overrides
  }
}

function macroMarketSnapshot(overrides: Partial<MacroMarketSnapshot> = {}): MacroMarketSnapshot {
  const readings = overrides.readings ?? [macroMarketReading(SERIES.dollarIndexReal), macroMarketReading(SERIES.gold)]
  return { state: readings.length > 0 ? 'available' : 'empty', asOf: AS_OF, caveats: [], ...overrides, readings }
}

/** The four FRED series the daily block renders, on one trading day. */
function macroRatesSnapshot(): MacroRatesSnapshot {
  return {
    state: 'available', asOf: AS_OF, caveats: ['official-daily-close'],
    // 契约自己算好的价差（百分点）：4.15 − 4.00 = 15bp。分析侧读它，不再自己减两腿。
    spreads: [{
      key: 'us10y-minus-us2y', actual: 0.15, previous: 0.13, period: '2026-09-24',
      window: [{ period: '2026-09-24', value: 0.15 }]
    }],
    readings: [
      { seriesId: SERIES_RATES.us10y, metricKey: 'US_10Y_YIELD', actual: 4.15, previous: 4.13, period: '2026-09-24', window: [{ period: '2026-09-24', value: 4.15 }] },
      { seriesId: SERIES_RATES.real10y, metricKey: 'US_REAL_YIELD_10Y', actual: 1.85, previous: 1.82, period: '2026-09-24', window: [{ period: '2026-09-24', value: 1.85 }] },
      { seriesId: SERIES_RATES.us2y, metricKey: 'US_2Y_YIELD', actual: 4.0, period: '2026-09-24', window: [{ period: '2026-09-24', value: 4.0 }] },
      { seriesId: SERIES_RATES.breakeven10y, metricKey: 'US_10Y_BREAKEVEN_INFLATION', actual: 2.3, period: '2026-09-24', window: [{ period: '2026-09-24', value: 2.3 }] }
    ]
  }
}

const SERIES_RATES = macroRatesSnapshotPublicPolicy.series

function queryEnvelope<T>(data: T, queryType: MarketIntelligenceQueryType = 'query_sentiment_snapshot'): MarketIntelligenceQueryResult<T> {
  return {
    schemaVersion: 1, queryId: 'query-1', queryType, asOf: AS_OF, servedAt: AS_OF,
    resultHash: 'hash', scope: {}, timeWindow: { to: AS_OF }, confidence: 1,
    caveats: [], sourceCoverage: [], evidenceRefs: [], data
  }
}

/** 一份健康度行：真实读取器给的就是这些字段，用例只关心状态，其余按"正常来源"补齐。 */
function sourceCoverage(sourceId: string, productionState: SourceCoverageAsOf['productionState'], confidence: number) {
  return {
    sourceId, sourceKind: 'rss', layer: 'collection', focusMarkets: [] as string[],
    readiness: 'live' as const, productionState, includedInResult: true, confidence, caveats: [] as SourceCoverageAsOf['caveats']
  }
}

/** 健康度信封必须带汇总：真实读取器返回的就是这两块，缺一块不是"健康度"。 */
function sourceHealthEnvelope(sources: readonly SourceCoverageAsOf[]) {
  const count = (state: SourceCoverageAsOf['productionState']) => sources.filter((source) => source.productionState === state).length
  return queryEnvelope({
    sources: [...sources],
    summary: { freshCount: count('fresh'), staleCount: count('stale'), failedCount: count('failed'), pendingCount: count('pending'), fixtureOnlyCount: count('fixture-only'), plannedCount: count('planned') }
  }, 'get_source_health')
}

const MARKET_OBSERVATION_KEY = JSON.stringify(['0xrouter', 'macro-calendar-0xrouter-economic-data', 'zh', JSON.stringify(['211664', 71565])])

function marketEvent(overrides: Partial<MarketCalendarEvent> = {}): MarketCalendarEvent {
  return {
    eventKey: '11111111-2222-3333-4444-555555555555', observationKey: MARKET_OBSERVATION_KEY,
    title: '美国核心CPI年率', countryCode: 'US', eventType: 'economic-indicator', importance: 'high',
    scheduledAt: '2026-09-10T12:30:00.000Z', consensus: { displayValue: '3.1' }, providerPrevious: { displayValue: '3.0' },
    providerActual: { displayValue: '3.2' }, source: 'Narwhal', sourceObservedAt: '2026-09-10T12:31:00.000Z',
    coverage: 'observed-unverified', ...overrides
  }
}

function marketPage(events: readonly MarketCalendarEvent[]): MarketCalendarPage {
  return { state: 'available', month: '2026-09', locale: 'zh', asOf: AS_OF, events,
    sources: marketCalendarPublicPolicy.kinds.map(eventType => ({ eventType, status: 'success',
      sourceObservedAt: '2026-09-10T00:00:00.000Z' })) }
}

function officialEvent(): MacroEconomicCalendarEventView {
  return {
    eventKey: 'US.CPI.2026-09-25', releaseGroupKey: 'US.BLS.CPI.2026-09', eventFamily: 'consumer-price-index',
    titleKey: 'cpi', countryCode: 'US', importance: 'high', periodKey: '2026-08', lifecycleState: 'released',
    coverage: 'available', scheduledDate: '2026-09-25', scheduledAt: AS_OF, releaseTimeSource: 'official', detectedAt: AS_OF,
    actual: { displayValue: '3.2%', unit: 'percent-yoy' }, consensus: null,
    consensusState: 'unavailable', surprise: 'consensus-unavailable', providerIds: ['macro-calendar-bls'], caveats: []
  }
}

/** 被测函数要的那个投影服务：桩按真实签名收窄，覆盖项也按真实签名检查。 */
type ContextQueryService = Parameters<typeof buildMarketAnalysisContext>[1]

function contextQueryService(overrides: Partial<ContextQueryService> = {}): ContextQueryService {
  // 基桩比端口宽（额外的舆情读取器只服务于别处的探针），所以先建对象再合并，类型在出口处收窄。
  const base = {
    querySentimentSnapshot: async () => queryEnvelope({ status: 'unknown', scopeType: 'asset', scopeKey: 'BTC', horizon: '1h', supportingImpactCount: 0, supportingItemCount: 0, supportingClusterCount: 0 }),
    querySentimentSeries: async () => queryEnvelope({ points: [] }, 'query_sentiment_series'),
    queryRelatedEvents: async () => queryEnvelope({ events: [] }, 'query_related_events'),
    queryImpactTimeline: async () => queryEnvelope({ impacts: [] }, 'query_impact_timeline'),
    getSourceHealth: async () => sourceHealthEnvelope([]),
    // 两个必需读取器：这一组用例不消费它们时，按"读不到/没有"给，与生产里缺读取器的处理一致。
    queryOpenInterestHistory: async () => ({ state: 'unavailable' as const, failureCode: 'open-interest-history-query-unavailable' as const }),
    queryCrossAssetSnapshot: async () => undefined,
    getEvidenceExcerpt: async () => queryEnvelope({}, 'get_evidence_excerpt'),
    queryFearGreedSnapshot: async () => ({ state: 'available', asOf: AS_OF, score: 42, bucket: 'fear', observedAt: AS_OF } satisfies FearGreedSnapshotResult),
    queryFundingRateHistory: async () => ({ state: 'available', asOf: AS_OF, btc: [{ observedAt: AS_OF, ratePercent: 0.01 }], eth: [{ observedAt: AS_OF, ratePercent: -0.02 }] } satisfies FundingRateHistoryResult),
    queryCapitalConditionsSnapshot: async () => ({
      state: 'available', asOf: AS_OF, etf: { state: 'unavailable' },
      coreStablecoins: { observedAt: AS_OF, verifiedAt: AS_OF, currentUsd: 100, change1dUsd: 1, change1dPercent: 1, change7dUsd: 2, change7dPercent: 2, change30dUsd: 3, change30dPercent: 3 },
      conclusion: 'partial'
    } satisfies CapitalConditionsSnapshotResult)
  }
  return { ...base, ...overrides }
}

describe('market analysis data-access matrix', () => {
  it('projects the five specialized domains with truthful three-layer access', () => {
    const result = buildMarketAnalysisDomainAccessMatrix({ asOf: AS_OF })

    expect(result.domains).toHaveLength(5)
    expect(result.domains).toEqual(expect.arrayContaining([
      expect.objectContaining({
        // 情绪域两条腿：指数（alternative-fear-greed）与 BTC 期权偏斜（deribit-options）。
        domain: 'sentiment', sourceIds: ['alternative-fear-greed', 'deribit-options'],
        admission: 'connected-but-not-agent-tool',
        publicQueryMethods: ['publicQueryService.queryFearGreedSnapshot', 'publicQueryService.querySentimentOptionsCard'],
        ipcMethods: ['intelligence.queryFearGreedSnapshot', 'intelligence.querySentimentOptionsCard'],
        agentToolAvailable: false, autoTriggerAllowed: false,
        queryState: 'missing', freshness: 'missing', asOf: AS_OF, factCount: 0, evidenceCount: 0
      }),
      expect.objectContaining({
        domain: 'funding', sourceIds: ['binance-futures-positioning'],
        admission: 'connected-but-not-agent-tool',
        publicQueryMethods: ['publicQueryService.queryFundingRateHistory'],
        ipcMethods: ['intelligence.queryFundingRateHistory'],
        agentToolAvailable: false
      }),
      expect.objectContaining({
        domain: 'capital', sourceIds: ['defillama-stablecoins', '0xrouter'],
        admission: 'connected-but-not-agent-tool',
        publicQueryMethods: ['publicQueryService.queryCapitalConditionsSnapshot'],
        ipcMethods: ['intelligence.queryCapitalConditionsSnapshot'],
        agentToolAvailable: false
      }),
      expect.objectContaining({
        domain: 'cross-asset', sourceIds: ['realmarketapi-market', 'binance-futures-positioning'],
        admission: 'connected-but-not-agent-tool',
        // The analysis reads the same snapshot the panel does; `ipcMethods` stays the panel's route.
        publicQueryMethods: ['publicQueryService.queryCrossAssetSnapshot'],
        ipcMethods: ['intelligence.crossAsset.query'], agentToolAvailable: false,
        queryState: 'not-comparable'
      }),
      expect.objectContaining({
        domain: 'macro',
        admission: 'connected-but-not-agent-tool',
        // The macro domain now carries two read-only agent tools (the dollar/gold snapshot and the
        // FRED daily block), so its tool flag is derived from the source registry rather than false.
        agentToolAvailable: true,
        sourceIds: expect.arrayContaining(['fred-rates-liquidity', 'twelve-data-market', 'policy-path-market']),
        publicQueryMethods: [
          'macroEconomicCalendarQueryService.queryMonth',
          'marketCalendarPublicQueryService.queryMonth',
          'publicQueryService.queryMacroMarketSnapshot',
          'publicQueryService.queryMacroRatesSnapshot',
          'publicQueryService.queryPolicyPath'
        ],
        ipcMethods: [
          'intelligence.macro.economicCalendar.queryMonth',
          'intelligence.macro.marketCalendar.queryMonth',
          'intelligence.macro.marketSnapshot.query',
          'intelligence.macro.ratesSnapshot.query',
          'intelligence.macro.policyPath.read'
        ]
      })
    ]))
    // Nothing is blocked any more: the dollar and gold now arrive through the admitted macro-market
    // source, and the dollar's synthetic construction is declared as a caveat on that source (asserted
    // with the per-source decisions below) rather than as a lower admission.
    expect(result.blockedSources).toEqual([])
    expect(result.instrumentIdentities).toEqual([...MARKET_ANALYSIS_CROSS_ASSET_INSTRUMENTS])
  })

  it('keeps the six admission decisions at source granularity', () => {
    const access = listMarketAnalysisSourceAccess()

    expect(access).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceId: 'macro-calendar-fed-schedule', admission: 'production-ready', agentToolAvailable: false, autoTriggerAllowed: true }),
      expect.objectContaining({ sourceId: 'macro-calendar-fed-statement', admission: 'production-ready', agentToolAvailable: false, autoTriggerAllowed: true }),
      expect.objectContaining({ sourceId: 'macro-calendar-fed-statement-history', admission: 'production-ready', agentToolAvailable: false, autoTriggerAllowed: true }),
      expect.objectContaining({ sourceId: 'macro-calendar-bls-schedule', admission: 'connected-but-not-agent-tool', agentToolAvailable: false }),
      expect.objectContaining({ sourceId: 'macro-calendar-bls-values', admission: 'connected-but-not-agent-tool', agentToolAvailable: false }),
      expect.objectContaining({ sourceId: 'macro-calendar-bls-ics-manual', admission: 'connected-but-not-agent-tool', agentToolAvailable: false }),
      expect.objectContaining({ sourceId: 'macro-calendar-bea-schedule', admission: 'production-ready', agentToolAvailable: false, autoTriggerAllowed: true }),
      expect.objectContaining({ sourceId: 'macro-calendar-bea-release-rss', admission: 'production-ready', agentToolAvailable: false, autoTriggerAllowed: true }),
      expect.objectContaining({ sourceId: 'alternative-fear-greed', admission: 'connected-but-not-agent-tool', agentToolAvailable: false, domains: ['sentiment'] }),
      // 期权偏斜：同一个域的第二条腿，读的是卡片那条接口，仍不由 agent 直接调用。
      expect.objectContaining({ sourceId: 'deribit-options', admission: 'connected-but-not-agent-tool', agentToolAvailable: false, domains: ['sentiment'] }),
      expect.objectContaining({ sourceId: 'binance-futures-positioning', admission: 'connected-but-not-agent-tool', agentToolAvailable: false }),
      expect.objectContaining({ sourceId: 'defillama-stablecoins', admission: 'connected-but-not-agent-tool', agentToolAvailable: false }),
      expect.objectContaining({ sourceId: '0xrouter', admission: 'connected-but-not-agent-tool', agentToolAvailable: false }),
      // Full admission with the official calendar: the unverified identity is carried as a
      // caveat, not as a lower admission, and these sources may trigger analysis.
      ...marketCalendarPublicPolicy.feedByKind.map((feedId) => expect.objectContaining({
        sourceId: feedId, admission: 'production-ready', autoTriggerAllowed: true, caveats: ['observed-unverified']
      })),
      expect.objectContaining({ sourceId: 'bea-economic-series', admission: 'planned', autoTriggerAllowed: false }),
      // FRED is connected and read by the dashboard's daily rate rows, but its granularity is a
      // trading-day close: the caveat rides with the source so no conclusion reads it as intraday.
      expect.objectContaining({
        sourceId: 'fred-rates-liquidity', admission: 'connected-but-not-agent-tool', autoTriggerAllowed: false,
        publicQueryMethods: ['macroRatesSnapshotQuery.snapshot'], ipcMethods: ['intelligence.macro.ratesSnapshot.query'],
        caveats: ['official-daily-close'],
        // Promoted to a read-only agent tool; still barred from starting an analysis.
        agentToolAvailable: true
      }),
      expect.objectContaining({
        sourceId: 'twelve-data-market', admission: 'production-ready', autoTriggerAllowed: false,
        caveats: expect.arrayContaining(['synthetic-dollar-index', 'provider-time-series']),
        agentToolAvailable: true
      }),
      // The policy path is one service feeding the panel card and the analysis context. It may
      // answer an agent tool, but the odds are not permission to start an analysis from a price.
      expect.objectContaining({
        sourceId: 'policy-path-market', admission: 'connected-but-not-agent-tool', autoTriggerAllowed: false,
        publicQueryMethods: ['publicQueryService.queryPolicyPath'], ipcMethods: ['intelligence.macro.policyPath.read'],
        caveats: ['odds-are-market-pricing', 'projections-from-latest-sep-meeting'], agentToolAvailable: true
      })
    ]))
    expect(access.some(item => item.admission === 'temporarily-paused')).toBe(false)
  })

  it('names the calendar feeds the public contract owns, so the matrix is not a fourth copy', () => {
    // 这三条以前是手抄的 id；契约里删掉/改名的那天，矩阵还留着旧名，读者看到的是「矩阵写着某源、
    // 数据来自另一处」。现在矩阵取自公开契约的 `feedByKind`（事实里的 sourceId 也取自它）。
    const evidenceIds = [...marketCalendarPublicPolicy.feedByKind]
    const access = listMarketAnalysisSourceAccess()
    const macroRows = access.filter((row) => row.domains.includes('macro'))
    for (const descriptorId of evidenceIds) {
      expect(macroRows).toEqual(expect.arrayContaining([
        expect.objectContaining({ sourceId: descriptorId, admission: 'production-ready' })
      ]))
    }
    // 反向：矩阵里的日历 id 必须能在某份注册表里查到（官方日历或证据链），不许出现只在矩阵里活着的名字。
    const registered = new Set<string>([
      ...evidenceIds,
      ...macroCalendarOfficialSourceRegistry.map((descriptor) => descriptor.descriptorId)
    ])
    const listedCalendarIds = access
      .map((row) => row.sourceId)
      .filter((sourceId) => sourceId.startsWith('macro-calendar-'))
    expect(listedCalendarIds.every((sourceId) => registered.has(sourceId))).toBe(true)
  })

  it('keeps the analysis caveat vocabulary and the rates wire contract naming one caveat', () => {
    // The analysis says `official-daily-close`; the wire publishes the same id. Drift between the two
    // would let the model read a daily series as if the panel had told it the granularity.
    expect(MARKET_INTELLIGENCE_QUERY_CAVEATS.officialDailyClose).toBe(macroRatesSnapshotPublicPolicy.caveats.officialDailyClose)
  })

  it.each([
    ['available', 'fresh'], ['empty', 'missing'], ['stale', 'stale'],
    ['unavailable', 'unavailable'], ['missing', 'missing'], ['not-comparable', 'closed']
  ] as const)('preserves %s as a runtime query state instead of inventing a value', (queryState, freshness) => {
    const observation: MarketAnalysisDomainObservation = { queryState, freshness, factCount: 0, evidenceCount: 0, caveats: [] }
    const result = buildMarketAnalysisDomainAccessMatrix({ asOf: AS_OF, observations: { funding: observation } })
    const funding = result.domains.find(domain => domain.domain === 'funding')!

    expect(funding.queryState).toBe(queryState)
    expect(funding.freshness).toBe(freshness)
    expect(funding.factCount).toBe(0)
    expect(funding.evidenceCount).toBe(0)
  })

  it('keeps the unverified 0xRouter actual separate and lets official actual win', () => {
    expect(resolveMacroActual({ official: { value: '2.1', observedAt: AS_OF }, provider: { value: '9.9', observedAt: AS_OF } }))
      .toEqual({ value: '2.1', source: 'official' })
    expect(resolveMacroActual({ official: null, provider: { value: '9.9', observedAt: AS_OF } }))
      .toEqual({ value: '9.9', source: 'observed-unverified' })
    expect(resolveMacroActual({ official: null, provider: null })).toEqual({ value: null, source: null })
  })

  it('does not mark stale capital/ETF data as confirmation of a recent event', () => {
    const result = buildMarketAnalysisDomainAccessMatrix({
      asOf: AS_OF,
      observations: {
        capital: { queryState: 'stale', freshness: 'stale', factCount: 2, evidenceCount: 2, caveats: ['stale-etf-cannot-confirm-recent-event'] }
      }
    })
    const capital = result.domains.find(domain => domain.domain === 'capital')!
    expect(capital.queryState).toBe('stale')
    expect(capital.caveats).toContain('stale-etf-cannot-confirm-recent-event')
    expect(capital.autoTriggerAllowed).toBe(false)
  })

  it('derives the manifest tools from the capability catalog and registers a handler for each', () => {
    const manifestToolNames = marketIntelligenceProductManifest.productAgentTools.map(tool => tool.toolName)
    const handlerIds: string[] = []
    registerIntelligenceAgentToolHandlers((registration) => handlerIds.push(registration.handlerId), {
      // 这条用例只数"注册了几个 handler"：端口里没有一个会被调用。
      jobRuntime: unusedPort<JobRuntime>(),
      intelligenceModule: unusedPort<IntelligenceModule>(),
      macroCalendarOps: unusedOps<MacroCalendarOps>(),
      crossAssetOps: unusedOps<CrossAssetOps>()
    })

    expect(manifestToolNames).toEqual(intelligenceAgentCapabilities.map(capability => capability.id))
    expect(manifestToolNames).toContain('get_market_analysis_context')
    expect(manifestToolNames).toEqual(expect.arrayContaining(['get_macro_market_snapshot', 'get_macro_rates_snapshot', 'get_policy_path', 'explain_figure']))
    // 顺序与 manifest 一致；`get_square_hot_topics` 是 350366b0f 加的，本用例的期望当时没跟上
    // （2026-12-07 在 HEAD 上是红的）。补的是期望，不是行为——manifest 本身没动。
    expect(marketIntelligenceProductManifest.tools.map(tool => tool.id)).toEqual([
      'get_market_analysis_context', 'get_macro_market_snapshot', 'get_macro_rates_snapshot', 'get_policy_path',
      'get_square_hot_topics', 'explain_figure'
    ])
    // 断言写成**集合内容与顺序**而不是条数：以后悄悄加一个或删一个都要在这里改一次。
    // 2026-12-07 补：这份期望停在 5 个技能，而 manifest 早已随各档智能体扩到 13 个
    //（各生肖一份 skill）。补的是期望，不是行为——manifest 本身没动。
    expect(marketIntelligenceProductManifest.skills.map(skill => skill.id)).toEqual([
      'market-analysis-skill-v1',
      'daily-brief-editor-skill-v1',
      // 2026-12-08 补：日历播报那条线加了取数规矩这份 skill（`contracts/agentSkills.ts:18`），
      // 这份期望没跟。补的是期望，不是行为——manifest 本身没动。
      'calendar-release-value-lookup-skill-v1',
      'macro-event-analysis-skill-v1',
      'news-sentiment-analysis-skill-v1',
      'market-state-skill-v1',
      'daily-review-skill-v1',
      'market-trading-skill-v1',
      // 2026-12-09 巳蛇（审稿发帖）拆成三本，这份期望当时没跟；2026-12-10 与丑牛那份一起补齐。
      'publish-angle-skill-v1',
      'publish-write-skill-v1',
      // 2026-12-13 银鳞·深评那本（`ced6f4be9`）。以下五本都是「manifest 加了、这份期望没跟」：
      'publish-deep-review-skill-v1',
      'publish-review-skill-v1',
      // 2026-12-15 观点评论母本（`c46dad226`）。
      'publish-playbook-skill-v1',
      // 2026-12-13 苍鳞那份《梳理素材》（`b57edf283`）。
      'publish-material-skill-v1',
      // 2026-12-13 能力清单随包走（`c9be89555`）。
      'capability-map-skill-v1',
      'calendar-broadcast-skill-v1',
      // 2026-12-10 加：丑牛自己的发布解读（与辰龙那份分开，用户 2026-12 定）。
      'ox-macro-event-analysis-skill-v1',
      // 2026-12-10 加：日历取证员（一次性任务）自己那份取证 skill，与发布解读分开。
      'calendar-evidence-scout-skill-v1',
      'fear-greed-skill-v1',
      'daily-briefing-skill-v1',
      'funds-skill-v1',
      'positioning-skill-v1',
      'session-open-skill-v1',
      // 2026-12-15《说人话》挂到全部角色（`cfc955c4c`）。
      'plain-speech-skill-v1',
      'intelligence-ops-skill-v1'
    ])
    /**
     * 智能体不再逐个列死（manifest 已随十二生肖扩到 17 个，列死必然过期——2026-12-07 这条就是这样红的）。
     * 这里改成两条真判据：①四个内置助手各自的工具/技能/工作流不变；②**引用完整性**——每个智能体挂的
     * 工具、技能、工作流都能在 manifest 自己的清单里找到。加一个智能体不用改这里，挂错一个立刻红。
     */
    const agents = new Map(marketIntelligenceProductManifest.agents.map(agent => [agent.id, agent]))
    expect(agents.get('crypto-market-analyst')).toMatchObject({
      toolIds: ['get_market_analysis_context', 'get_macro_market_snapshot', 'get_macro_rates_snapshot', 'get_policy_path', 'explain_figure'],
      skillIds: ['market-analysis-skill-v1', 'intelligence-ops-skill-v1'],
      workflowIds: ['market-analysis-auto-run-v1']
    })
    expect(agents.get('macro-event-analyst')).toMatchObject({
      toolIds: ['get_macro_market_snapshot', 'get_macro_rates_snapshot', 'get_policy_path', 'explain_figure', 'search_release_value'],
      skillIds: ['macro-event-analysis-skill-v1', 'calendar-release-value-lookup-skill-v1'], workflowIds: []
    })
    expect(agents.get('news-sentiment-analyst')).toMatchObject({
      toolIds: ['get_market_analysis_context', 'explain_figure'],
      skillIds: ['news-sentiment-analysis-skill-v1'], workflowIds: []
    })
    expect(agents.get('daily-brief-editor')).toMatchObject({
      toolIds: [], skillIds: ['daily-brief-editor-skill-v1'], workflowIds: []
    })
    // 智能体的 `toolIds` 指的是**能力目录**（32 条），不是 manifest.tools（那 6 条是 DSH 工具）。
    const declaredTools = new Set<string>(intelligenceAgentCapabilities.map(capability => capability.id))
    const declaredSkills = new Set<string>(marketIntelligenceProductManifest.skills.map(skill => skill.id))
    const declaredWorkflows = new Set<string>((marketIntelligenceProductManifest.workflows ?? []).map(workflow => workflow.id))
    for (const agent of marketIntelligenceProductManifest.agents) {
      for (const toolId of agent.toolIds ?? []) expect(declaredTools.has(toolId), `${agent.id} tool ${toolId}`).toBe(true)
      for (const skillId of agent.skillIds ?? []) expect(declaredSkills.has(skillId), `${agent.id} skill ${skillId}`).toBe(true)
      for (const workflowId of agent.workflowIds ?? []) expect(declaredWorkflows.has(workflowId), `${agent.id} workflow ${workflowId}`).toBe(true)
    }
    expect(marketIntelligenceProductManifest.workflows.map(workflow => workflow.id)).toEqual(['market-analysis-auto-run-v1'])
    expect(compareMarketAnalysisAgentToolRegistration(manifestToolNames, handlerIds)).toEqual({
      registeredToolCount: intelligenceAgentCapabilities.length,
      mismatchCount: 0
    })
  })

  it('names the macro limitations in the tool descriptions the model reads', () => {
    const tools = marketIntelligenceProductManifest.productAgentTools ?? []
    const market = tools.find(tool => tool.toolName === 'get_macro_market_snapshot')
    const rates = tools.find(tool => tool.toolName === 'get_macro_rates_snapshot')

    // A model that never opens the admission matrix must still learn the limits from the tool itself.
    expect(market?.description).toContain('synthetic-dollar-index')
    expect(market?.description).toContain('dxy-synthetic')
    expect(market?.description).toContain('15m/1h/4h/24h')
    expect(rates?.description).toContain('official-daily-close')
    expect(rates?.description).toContain('日频')
    expect(rates?.description).toContain('休市')
    expect(rates?.description).toContain('滞后')
    for (const tool of [market, rates]) {
      expect(tool).toMatchObject({ readOnly: true, requiresTemporalBoundary: false })
      expect(JSON.stringify(tool)).not.toMatch(/https?:\/\/|apikey|api[_-]?key/i)
    }
  })

  it('prints only the safe MI-A03A acceptance marker', () => {
    const marker = formatMarketAnalysisDataAccessAcceptanceMarker({
      domains: 5, runtimeStatusCasesCovered: 6, agentToolsRegistered: 6, agentToolMismatch: 0
    })
    console.log(marker)
    expect(marker).toBe('{"marker":"MI_ANALYSIS_ACCEPTANCE","package":"MI-A03A","event":"data-access-matrix","status":"pass","details":{"domains":5,"runtimeStatusCasesCovered":6,"agentToolsRegistered":6,"agentToolMismatch":0}}')
    expect(marker).not.toMatch(/https?:\/\/|\/Users\/|api[_-]?key|token|prompt|raw/i)
  })

  it('prints a renderer-safe data-access harness without provider or local details', () => {
    const harness = formatMarketAnalysisDataAccessHarness(buildMarketAnalysisDomainAccessMatrix({ asOf: AS_OF }))
    console.log(harness)

    expect(JSON.parse(harness)).toMatchObject({
      asOf: AS_OF,
      domains: expect.arrayContaining([
        expect.objectContaining({ domain: 'macro', agentToolAvailable: true, factCount: 0, evidenceCount: 0 }),
        expect.objectContaining({ domain: 'capital', agentToolAvailable: false })
      ])
    })
    expect(JSON.parse(harness).sources).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceId: 'twelve-data-market', admission: 'production-ready', agentToolAvailable: true, caveats: expect.arrayContaining(['synthetic-dollar-index']) }),
      expect.objectContaining({ sourceId: 'fred-rates-liquidity', agentToolAvailable: true, caveats: ['official-daily-close'] }),
      expect.objectContaining({ sourceId: marketCalendarPublicPolicy.feedByKind[0], admission: 'production-ready', autoTriggerAllowed: true })
    ]))
    expect(harness).not.toMatch(/https?:\/\/|\/Users\/|api[_-]?key|token|prompt|raw|error/i)
  })

  it('rejects a missing or non-canonical asOf before querying any domain', async () => {
    const service = contextQueryService()
    const result = await buildMarketAnalysisContext({
      eventGroupId: 'mi-eg-test', asOf: '2026-09-25T08:30:00Z'
    }, service)

    expect(result).toEqual({ state: 'unavailable', errorCode: 'analysis-as-of-invalid' })
  })

  it('rejects future and symbol-bearing input without exposing the thrown detail', async () => {
    const service = contextQueryService()
    await expect(buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: '2999-09-25T08:30:00.000Z' }, service)).resolves.toEqual({ state: 'unavailable', errorCode: 'analysis-as-of-invalid' })
    const hostile = { eventGroupId: 'mi-eg-test', asOf: AS_OF, [Symbol('secret')]: 'private' } as never
    await expect(buildMarketAnalysisContext(hostile, service)).resolves.toEqual({ state: 'unavailable', errorCode: 'analysis-as-of-invalid' })
  })

  it('reads the cross-asset snapshot and clears the domain once it carries comparable price evidence', async () => {
    const wired = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF },
      contextQueryService({ queryCrossAssetSnapshot: async ({ range }) => crossAssetSnapshotFor(range) }))

    expect(wired.state).toBe('available')
    if (wired.state !== 'available') return
    // The two "数据限制" entries the reader reported trace back to this domain being missing.
    expect(wired.missingDomains).not.toContain('cross-asset')
    const prices = wired.facts.filter(fact => fact.domain === 'cross-asset' && fact.metric.startsWith('price-return'))
    expect(prices.length).toBeGreaterThan(0)
    expect(prices.some(fact => fact.comparability === 'comparable')).toBe(true)
    expect(wired.facts.some(fact => fact.domain === 'cross-asset' && fact.metric === 'relative-return-2h' && fact.comparability === 'comparable')).toBe(true)

    // Not wired: the domain stays exactly as unhelpful as it is today, rather than crashing.
    const bare = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService())
    expect(bare.state === 'available' && bare.missingDomains).toContain('cross-asset')
  })

  it('says which cross-asset legs were not read, and stays silent when the domain is simply not wired', async () => {
    // 四态分开（Chief 2026-12-07）：整段失败 / 部分腿缺 / 未接线。未接线**一条 caveat 都不写**——
    // 否则 headless 与测试装配每跑一条假故障，读者收到的是假警报。
    const whole = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF },
      contextQueryService({
        queryCrossAssetSnapshot: async () => undefined,
        getCrossAssetQueryFailure: () => 'threw:timeout'
      }))
    expect(whole.state).toBe('available')
    if (whole.state === 'available') expect(whole.caveats).toContain('cross-asset-read-failed')

    const partial = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF },
      contextQueryService({
        queryCrossAssetSnapshot: async ({ range }) => crossAssetSnapshotFor(range),
        getCrossAssetQueryFailure: () => null
      }))
    expect(partial.state).toBe('available')
    if (partial.state === 'available') {
      // 码是**裸码**：`caveats` 没有参数位，带后缀会原样上屏。哪几条腿由正文按结构化 missing 点名。
      expect(partial.caveats).toContain('cross-asset-legs-missing')
      expect(partial.caveats.some(caveat => caveat.startsWith('cross-asset-legs-missing:'))).toBe(false)
      // 部分缺时域仍算「读到了」。
      expect(partial.missingDomains).not.toContain('cross-asset')
    }

    // ③ 间歇性失败的排障入口：日志里必须同时有「哪几条腿」与「失败类型」。
    const logs: string[] = []
    const warn = vi.spyOn(console, 'warn').mockImplementation((line: unknown) => { logs.push(String(line)) })
    try {
      await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF },
        contextQueryService({
          queryCrossAssetSnapshot: async ({ range }) => crossAssetSnapshotFor(range),
          getCrossAssetQueryFailure: () => 'threw:timeout'
        }))
    } finally {
      warn.mockRestore()
    }
    const marker = logs.map(line => { try { return JSON.parse(line) as { marker?: string; reason?: string; legs?: unknown[] } } catch { return {} } })
      .find(entry => entry.marker === 'MI_ANALYSIS_CROSS_ASSET_LEGS_MISSING')
    expect(marker).toBeDefined()
    // 没有失败类型，间歇性跨资产失败只能靠 job 表倒推（2026-12-07 真机）。
    expect(marker!.reason).toBe('threw:timeout')
    expect(Array.isArray(marker!.legs) && marker!.legs.length > 0).toBe(true)

    // 未接线：即使读不到，也不许写任何跨资产 caveat。
    const notWired = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF },
      contextQueryService({
        queryCrossAssetSnapshot: async () => undefined,
        getCrossAssetQueryFailure: () => 'not-wired'
      }))
    expect(notWired.state).toBe('available')
    if (notWired.state === 'available') {
      expect(notWired.caveats.filter(caveat => caveat.startsWith('cross-asset-'))).toEqual([])
      // 只断「没 caveat」会漏掉「也没进 missingDomains」——未接线必须让域进 missingDomains，
      // 否则「不写 caveat」就变成了「画成健康」（架构师 2026-12-07 要求的两条用例之一）。
      expect(notWired.missingDomains).toContain('cross-asset')
    }
  })

  it('rejects an invalid maxFacts value instead of silently restoring the default', async () => {
    await expect(buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF, maxFacts: 0 }, contextQueryService()))
      .resolves.toEqual({ state: 'unavailable', errorCode: 'analysis-context-max-facts-invalid' })
    await expect(buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF, maxFacts: 1.5 }, contextQueryService()))
      .resolves.toEqual({ state: 'unavailable', errorCode: 'analysis-context-max-facts-invalid' })
  })

  it('turns hostile query projections into a safe unavailable domain without throwing', async () => {
    const hostileService = contextQueryService({
      queryFundingRateHistory: async () => new Proxy({}, { get() { throw new Error('https://secret.example.test/raw') } }) as unknown as FundingRateHistoryResult
    })
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, hostileService)

    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.domainAccess.find(domain => domain.domain === 'funding')).toMatchObject({ queryState: 'unavailable', freshness: 'unavailable' })
    expect(JSON.stringify(result)).not.toMatch(/https?:\/\/|secret|raw/i)
  })

  it('contains hostile getters inside a domain projection', async () => {
    const hostile = { state: 'available' as const } as Record<string, unknown>
    Object.defineProperty(hostile, 'btc', { get: () => { throw new Error('provider payload') } })
    Object.defineProperty(hostile, 'eth', { get: () => { throw new Error('provider payload') } })
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
      queryFundingRateHistory: async () => hostile as unknown as FundingRateHistoryResult
    }))

    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.domainAccess.find(domain => domain.domain === 'funding')).toMatchObject({ queryState: 'unavailable', freshness: 'unavailable' })
    expect(JSON.stringify(result)).not.toContain('provider payload')
  })

  it('maps pending and unknown source health to degraded instead of healthy', async () => {
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
      getSourceHealth: async () => sourceHealthEnvelope([
        sourceCoverage('pending-source', 'pending', 0.2),
        sourceCoverage('unknown-source', 'unknown', 0.2),
        sourceCoverage('fixture-source', 'fixture-only', 0.2),
        sourceCoverage('fresh-source', 'fresh', 0.9)
      ])
    }))

    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.sourceHealth).toEqual(expect.arrayContaining([
      { sourceId: 'pending-source', status: 'degraded', asOf: AS_OF },
      { sourceId: 'unknown-source', status: 'degraded', asOf: AS_OF },
      { sourceId: 'fixture-source', status: 'paused', asOf: AS_OF },
      { sourceId: 'fresh-source', status: 'healthy', asOf: AS_OF }
    ]))
  })

  it('aggregates five domains, preserves domain access, and reports missing domains explicitly', async () => {
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService())

    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.profileId).toBe('crypto-market-analysis-v1')
    expect(result.domainAccess).toHaveLength(5)
    expect(result.domainAccess.find(domain => domain.domain === 'funding')).toMatchObject({
      queryState: 'available', freshness: 'fresh', factCount: 2, evidenceCount: 2, agentToolAvailable: false
    })
    expect(result.domainAccess.find(domain => domain.domain === 'funding')?.caveats).not.toContain('evidence-unavailable')
    expect(result.domainAccess.find(domain => domain.domain === 'macro')).toMatchObject({ queryState: 'missing' })
    expect(result.missingDomains).toEqual(expect.arrayContaining(['macro', 'cross-asset']))
    expect(result.facts.map(fact => fact.domain)).toEqual(expect.arrayContaining(['capital', 'sentiment', 'funding']))
    expect(result.facts.every(fact => fact.asOf === AS_OF)).toBe(true)
    expect(JSON.stringify(result)).not.toMatch(/https?:\/\/|\/Users\/|api[_-]?key|token|raw|provider error/i)
  })

  it('gives the fear-greed fact a resolvable query evidence ref, so a fear-greed-triggered run is not judged truncated', async () => {
    // 恐惧贪婪的模块信号（2026-11-28 登记）：触发之后这一跑要能指着「它自己那条事实」回答。
    // `fact()` 里 `evidenceRefId: null` 只是占位；`attachQueryEvidence` 会补 `query:<sourceId>:...`。
    // 这里两条断言缺一不可：①补上了、且能落到本快照的证据引用里；②因此焦点不是「被截断」。
    // 只写②的话，以后有人把补引用挪到预算裁剪之后，这条也照样绿。
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService())
    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    const fearGreed = result.facts.find(fact => fact.metric === 'fear-greed-index')
    expect(fearGreed).toBeDefined()
    expect(fearGreed?.evidenceRefId).toMatch(/^query:/)
    expect(result.evidenceRefs.some(ref => ref.evidenceRefId === fearGreed?.evidenceRefId)).toBe(true)

    // 变更记录里只放这一条事实：模拟「这一跑是恐惧贪婪变了才跑的」。
    const previous = {
      snapshotHash: 'previous-snapshot',
      facts: result.facts.filter(fact => fact.metric !== 'fear-greed-index'),
      missingDomains: result.missingDomains,
      caveats: result.caveats,
      evidenceRefs: result.evidenceRefs
    }
    const withChange = { ...result, change: computeSnapshotChange({ current: result, previous }) }
    const focus = resolveTriggerFocus(withChange)
    expect(focus.mode).not.toBe('not-applicable:truncated')
    expect(focus.mode).toBe('strict')
    expect(focus.triggers.map(trigger => trigger.factId)).toContain(fearGreed?.factId)
  })

  it('reads the option-skew leg into the sentiment domain, and names the gap when that leg fails', async () => {
    // 情绪域的第二条腿（2026-11-28 分析纳入 include）：接线了就必须读，读到了就进事实、
    // 带可解析的 query 证据引用；读不到就写缺口，不许因为指数还在就当两条都读到了。
    const skewCard = {
      asOf: AS_OF, windowDays: 30 as const, timeZone: 'UTC',
      fearGreed: { state: 'empty' as const },
      vix: { state: 'empty' as const },
      dvol: { state: 'not-connected' as const },
      price: { state: 'empty' as const },
      optionSkew: {
        state: 'available' as const,
        latest: { riskReversal: 105, observedAt: AS_OF, tenorDays: 30 as const, putIv25: 60, callIv25: 55, expiries: ['2026-12-25', '2026-12-26'] as const },
        direction: { kind: 'flat' as const }, observedAt: AS_OF, latestDay: '2026-09-25', daysAgo: 0, stale: false,
        seriesStart: '2026-08-01',
        points: [
          { day: '2026-09-25', observedAt: AS_OF, riskReversal: 105 },
          { day: '2026-09-24', observedAt: '2026-09-24T00:00:00.000Z', riskReversal: 100 }
        ]
      }
    }

    const wired = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
      querySentimentOptionsCard: async () => skewCard
    }))
    expect(wired.state).toBe('available')
    if (wired.state !== 'available') return
    const skewFact = wired.facts.find(fact => fact.metric === 'option-skew-risk-reversal-points')
    expect(skewFact).toMatchObject({ domain: 'sentiment', value: 105, unit: 'points', sourceId: 'deribit-options' })
    expect(skewFact?.evidenceRefId).toMatch(/^query:/)
    expect(wired.evidenceRefs.some(ref => ref.evidenceRefId === skewFact?.evidenceRefId)).toBe(true)
    // 只有两个日桶：五桶变化算不出来，就不发那条事实（不拿两天冒充五天）。
    expect(wired.facts.some(fact => fact.metric === 'option-skew-change-5d-points')).toBe(false)

    const failed = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
      querySentimentOptionsCard: async () => ({ ...skewCard, optionSkew: { state: 'unavailable', failureCode: 'option-skew-query-unavailable' } })
    }))
    expect(failed.state).toBe('available')
    if (failed.state !== 'available') return
    expect(failed.facts.some(fact => fact.metric.startsWith('option-skew-'))).toBe(false)
    expect(failed.caveats).toContain(MARKET_ANALYSIS_CONTEXT_CAVEATS.optionSkewUnavailable)
  })

  it('projects the month\'s calendar events into macro facts with the page identity and source', async () => {
    // 切换后分析只读一个入口（标准表的月查询）：as-of 可见性现在是页面契约保证的（`isMarketCalendarEvent`
    // 校验 `sourceObservedAt <= asOf`），这里验的是「页面事件 → 事实 + 证据」这一跳。
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
      queryMarketCalendarMonth: () => marketPage([
        marketEvent({
          observationKey: 'US.CPI.NSA.YOY|2026-08|2026-09-25', eventNameKey: 'US.CPI.NSA.YOY',
          title: '美国核心CPI年率', scheduledAt: '2026-09-25T08:30:00.000Z', sourceObservedAt: AS_OF
        })
      ])
    }))

    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    const macroFacts = result.facts.filter(fact => fact.domain === 'macro')
    expect(macroFacts.map(fact => fact.value)).toEqual(expect.arrayContaining(['美国核心CPI年率', 'released', '3.2', '3.1']))
    expect(result.domainAccess.find(domain => domain.domain === 'macro')).toMatchObject({ queryState: 'available', factCount: macroFacts.length })
    expect(macroFacts.every(fact => fact.evidenceRefId && result.evidenceRefs.some(ref => ref.evidenceRefId === fact.evidenceRefId))).toBe(true)
    expect(result.evidenceRefs).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceId: marketCalendarPublicPolicy.feedByKind[0], detectedAt: AS_OF, visibleAt: AS_OF })
    ]))
  })

  it('reads the dollar and gold snapshot into macro facts, and a synthetic dollar keeps its caveat', async () => {
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
      queryMacroMarketSnapshot: () => macroMarketSnapshot({ readings: [macroMarketReading(SERIES.dollarIndexReal), macroMarketReading(SERIES.gold)] })
    }))

    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    const dollar = result.facts.find(fact => fact.metric === 'dollar-index-level')
    expect(dollar).toMatchObject({
      domain: 'macro', sourceId: 'twelve-data-market', value: 102.24, unit: 'index-point', observedAt: AS_OF
    })
    expect(result.facts.some(fact => fact.metric === 'dollar-index-return-24h' && fact.unit === 'percent')).toBe(true)
    expect(result.facts.some(fact => fact.metric === 'gold-price-usd-oz' && fact.unit === 'USD/oz')).toBe(true)
    expect(result.caveats).not.toContain('synthetic-dollar-index')

    const synthetic = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
      queryMacroMarketSnapshot: () => macroMarketSnapshot({ readings: [macroMarketReading(SERIES.dollarIndex)] })
    }))
    expect(synthetic.state).toBe('available')
    if (synthetic.state !== 'available') return
    expect(synthetic.facts.find(fact => fact.metric === 'dollar-index-level')?.value).toBe(101.42)
    // The label rides with the value: no conclusion may quote this level as the official index.
    expect(synthetic.caveats).toContain('synthetic-dollar-index')
    expect(synthetic.domainAccess.find(domain => domain.domain === 'macro')?.caveats).toContain('synthetic-dollar-index')
    expect(synthetic.caveats).toContain('provider-time-series')
  })

  it('never states an expired dollar reading as current, and names the gap instead', async () => {
    const expired = macroMarketReading(SERIES.dollarIndexReal, { atMs: Date.parse(AS_OF) - macroMarketSnapshotPublicPolicy.dollarIndexFreshnessMs - 1 })
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
      queryMacroMarketSnapshot: () => macroMarketSnapshot({ readings: [expired, macroMarketReading(SERIES.gold)] })
    }))

    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.facts.some(fact => fact.subject === 'usd-index')).toBe(false)
    expect(result.caveats).toContain('query-stale')
    // Gold arrived in the same snapshot, so the domain is available while the gap stays named.
    expect(result.facts.some(fact => fact.metric === 'gold-price-usd-oz')).toBe(true)
  })

  it('reads the FRED daily block into macro facts with the observation date and the daily-close caveat', async () => {
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
      queryMacroRatesSnapshot: () => macroRatesSnapshot()
    }))

    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    const tenYear = result.facts.find(fact => fact.metric === 'us-10y-yield')
    expect(tenYear).toMatchObject({ domain: 'macro', sourceId: 'fred-rates-liquidity', value: 4.15, unit: 'percent' })
    // "截至 YYYY-MM-DD": the trading day is readable from the fact, not only from the snapshot.
    expect(tenYear?.observedAt).toBe('2026-09-24T00:00:00.000Z')
    expect(result.facts.find(fact => fact.metric === 'us-10y-real-yield')?.unit).toBe('percent')
    // A yield difference is basis points, never a percent.
    expect(result.facts.find(fact => fact.metric === 'us-10y-2y-term-spread')).toMatchObject({ unit: 'bp' })
    expect(result.caveats).toContain('official-daily-close')
    expect(result.domainAccess.find(domain => domain.domain === 'macro')?.caveats).toContain('official-daily-close')
  })

  it('records the macro fact budget share so the macro block cannot crowd out the other domains', async () => {
    const monthly = Array.from({ length: 40 }, (_, index) =>
      marketEvent({ observationKey: `${MARKET_OBSERVATION_KEY}-${index}`, scheduledAt: `2026-09-${String((index % 28) + 1).padStart(2, '0')}T12:30:00.000Z` }))
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF, maxFacts: 160 }, contextQueryService({
      queryMarketCalendarMonth: () => marketPage(monthly),
      queryMacroMarketSnapshot: () => macroMarketSnapshot({ readings: [macroMarketReading(SERIES.dollarIndexReal), macroMarketReading(SERIES.gold)] }),
      queryMacroRatesSnapshot: () => macroRatesSnapshot()
    }))

    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    const macroFacts = result.facts.filter(fact => fact.domain === 'macro')
    expect(macroFacts.length).toBeLessThanOrEqual(MARKET_ANALYSIS_CONTEXT_FACT_BUDGET.maximumMacroFacts)
    // The macro-market and FRED facts are part of the same budget and survive beside the calendar's.
    expect(macroFacts.some(fact => fact.metric === 'dollar-index-level')).toBe(true)
    expect(macroFacts.some(fact => fact.metric === 'us-10y-yield')).toBe(true)
    expect(new Set(result.facts.map(fact => fact.domain)).size).toBeGreaterThan(1)
  })

  it('leaves the macro domain available when one of its three producers is unwired', async () => {
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
      queryMacroRatesSnapshot: () => macroRatesSnapshot()
    }))

    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    // The official and 0xRouter calendars are absent in this service, but the rates landed.
    expect(result.caveats).toContain('macro-calendar-query-not-wired')
    expect(result.missingDomains).not.toContain('macro')
    expect(result.domainAccess.find(domain => domain.domain === 'macro')).toMatchObject({ queryState: 'available' })
  })

  it('reports the month as unreadable when the calendar page cannot be read, never as "no events"', async () => {
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
      queryMarketCalendarMonth: () => ({ state: 'unavailable', failureCode: 'query-unavailable' })
    }))

    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.domainAccess.find(domain => domain.domain === 'macro')).toMatchObject({ queryState: 'unavailable', freshness: 'unavailable', factCount: 0 })
    expect(result.missingDomains).toContain('macro')
    expect(result.caveats).toContain('macro-calendar-unavailable')
    // 「读不到」不许被写成「这个月没有事件」。
    expect(result.caveats).not.toContain('macro-calendar-empty')
  })

  it('projects the Narwhal market route as macro facts with a named unverified identity', async () => {
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
      queryMacroEconomicCalendarMonth: async () => ({ state: 'unavailable', failureCode: 'calendar-query-unavailable' }),
      queryMarketCalendarMonth: () => marketPage([marketEvent()])
    }))

    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    const macroFacts = result.facts.filter(fact => fact.domain === 'macro')
    expect(macroFacts.map(fact => fact.value)).toEqual(expect.arrayContaining(['美国核心CPI年率', 'released', '3.2', '3.0']))
    expect(macroFacts.map(fact => fact.value)).not.toContain('US')
    expect(macroFacts.every(fact => fact.sourceId === 'macro-calendar-narwhal-economic-data')).toBe(true)
    expect(result.domainAccess.find(domain => domain.domain === 'macro')).toMatchObject({ queryState: 'available', factCount: macroFacts.length })
    expect(result.caveats).toContain('observed-unverified')
    expect(result.missingDomains).not.toContain('macro')
    expect(result.evidenceRefs).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceId: 'macro-calendar-narwhal-economic-data', detectedAt: '2026-09-10T12:31:00.000Z' })
    ]))
  })

  it('attributes a macro fact to the provided consensus and expected difference, never to storage identity', async () => {
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
      queryMarketCalendarMonth: () => marketPage([marketEvent({ observationKey: JSON.stringify(['0xrouter', 'macro-calendar-0xrouter-economic-data', 'zh', JSON.stringify(['a', 1])]) })])
    }))

    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    const macroFacts = result.facts.filter(fact => fact.domain === 'macro')
    expect(macroFacts.every(fact => fact.evidenceRefId && result.evidenceRefs.some(ref => ref.evidenceRefId === fact.evidenceRefId))).toBe(true)
    expect(JSON.stringify(result)).not.toMatch(/observationKey|market_fact_key|211664|sourceEventId|evidenceHash|collectionId/)
    expect(result.caveats).toContain('provider-title-is-display-name')
    expect(result.caveats).not.toContain('macro-calendar-consensus-unavailable')
  })

  it('keeps the other domains in the context when a provider month overflows the fact budget', async () => {
    const many = Array.from({ length: 40 }, (_, index) =>
      marketEvent({ observationKey: `${MARKET_OBSERVATION_KEY}-${index}`, scheduledAt: `2026-09-${String((index % 28) + 1).padStart(2, '0')}T12:30:00.000Z` }))
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
      queryMarketCalendarMonth: () => marketPage(many)
    }))

    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    // The macro share is capped so a provider cannot evict the other domains; only a slice of
    // the admitted observations' facts (7 metrics each) survives.
    const macroFacts = result.facts.filter(fact => fact.domain === 'macro').length
    expect(macroFacts).toBeLessThanOrEqual(MARKET_ANALYSIS_CONTEXT_FACT_BUDGET.maximumMacroFacts)
    expect(macroFacts).toBeGreaterThan(0)
    expect(new Set(result.facts.map(fact => fact.domain))).toEqual(new Set(['macro', 'capital', 'sentiment', 'funding']))
    expect(result.caveats).toContain('provider-observations-truncated')
    // More of the provider month is admitted than before (so a day's high-importance releases fit),
    // which means the *global* fact budget now bounds this fixture too. That is the budget doing its
    // job and saying so — what must never happen is a domain disappearing, which is asserted above.
    expect(result.caveats).toContain('max-items-truncated')
  })

  it('tells "read fine, nothing this month" apart from "could not read"', async () => {
    // Chief 点名要保留的那条：某类来源 success-empty 才能说「没有」；整页 unavailable 必须说「读不到」。
    const empty = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
      queryMarketCalendarMonth: () => marketPage([])
    }))
    expect(empty.state).toBe('available')
    if (empty.state !== 'available') return
    expect(empty.domainAccess.find(domain => domain.domain === 'macro')).toMatchObject({ queryState: 'empty' })
    expect(empty.caveats).toContain('macro-calendar-empty')

    const unreadable = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
      queryMarketCalendarMonth: () => ({ state: 'unavailable', failureCode: 'query-unavailable' })
    }))
    expect(unreadable.state).toBe('available')
    if (unreadable.state !== 'available') return
    expect(unreadable.domainAccess.find(domain => domain.domain === 'macro')).toMatchObject({ queryState: 'unavailable' })
    expect(unreadable.caveats).not.toContain('macro-calendar-empty')
  })

  it('names the unwired macro routes instead of inventing an empty month', async () => {
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService())

    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.domainAccess.find(domain => domain.domain === 'macro')).toMatchObject({ queryState: 'missing', factCount: 0 })
    expect(result.caveats).toContain('macro-calendar-query-not-wired')
    expect(result.missingDomains).toContain('macro')
  })

  it('assigns safe query evidence to numeric facts so the analysis model can use them', async () => {
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService())

    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.facts.length).toBeGreaterThan(0)
    expect(result.facts.every((fact) => fact.evidenceRefId && result.evidenceRefs.some((ref) => ref.evidenceRefId === fact.evidenceRefId))).toBe(true)
    expect(result.domainAccess.find((domain) => domain.domain === 'funding')).toMatchObject({ evidenceCount: 2 })
    expect(result.domainAccess.find((domain) => domain.domain === 'capital')).toMatchObject({ evidenceCount: 4 })
  })

  it('counts ETF rows as capital facts and does not report a false evidence gap', async () => {
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
      queryCapitalConditionsSnapshot: async () => ({
        state: 'available', asOf: AS_OF,
        etf: {
          state: 'available', schemaVersion: 1, sourceId: '0xrouter', windowEnd: '2026-09-24', verifiedAt: AS_OF,
          btc: { asset: 'BTC', rows: [{ tradingDate: '2026-09-24', netFlowUsd: 10, observedAt: AS_OF }] },
          eth: { asset: 'ETH', rows: [{ tradingDate: '2026-09-24', netFlowUsd: -5, observedAt: AS_OF }] }
        },
        coreStablecoins: { observedAt: AS_OF, verifiedAt: AS_OF, currentUsd: 100, change1dUsd: 1, change1dPercent: 1, change7dUsd: 2, change7dPercent: 2, change30dUsd: 3, change30dPercent: 3 },
        conclusion: 'partial'
      })
    }))

    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.domainAccess.find((domain) => domain.domain === 'capital')).toMatchObject({ factCount: 6, evidenceCount: 6 })
    expect(result.domainAccess.find((domain) => domain.domain === 'capital')?.caveats).not.toContain('evidence-unavailable')
    expect(result.facts.filter((fact) => fact.metric === 'etf-net-flow-usd')).toHaveLength(2)
  })

  it('keeps the stablecoin readings when another domain overflows the budget', async () => {
    const days = Array.from({ length: 10 }, (_, index) => ({
      tradingDate: `2026-09-${String(index + 10).padStart(2, '0')}`, netFlowUsd: (index + 1) * 10, observedAt: AS_OF
    }))
    const points = Array.from({ length: 180 }, (_, index) => ({ observedAt: AS_OF, ratePercent: index / 100 }))
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF, maxFacts: 160 }, contextQueryService({
      queryFundingRateHistory: async () => ({ state: 'available', asOf: AS_OF, btc: points, eth: points }),
      queryCapitalConditionsSnapshot: async () => ({
        state: 'available', asOf: AS_OF,
        etf: {
          state: 'available', schemaVersion: 1, sourceId: '0xrouter', windowEnd: '2026-09-19', verifiedAt: AS_OF,
          btc: { asset: 'BTC', rows: days },
          eth: { asset: 'ETH', rows: days }
        },
        coreStablecoins: { observedAt: AS_OF, verifiedAt: AS_OF, currentUsd: 100, change1dUsd: 1, change1dPercent: 1, change7dUsd: 2, change7dPercent: 2, change30dUsd: 3, change30dPercent: 3 },
        conclusion: 'partial'
      })
    }))

    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.caveats).toContain('max-items-truncated')
    // Capping the ETF window is what keeps capital out of the budget fight: the overflow is
    // funding's own volume, and the four stablecoin readings — the first thing the page reads —
    // must still be in the snapshot the model is handed.
    expect(result.facts.filter((fact) => fact.subject === 'stablecoins').map((fact) => fact.metric).sort())
      .toEqual(['change-1d-usd', 'change-30d-usd', 'change-7d-usd', 'current-usd'])
    expect(result.facts.filter((fact) => fact.metric === 'etf-net-flow-usd')).toHaveLength(10)
  })

  it('caps facts at 160 and records the truncation caveat', async () => {
    const points = Array.from({ length: 180 }, (_, index) => ({ observedAt: AS_OF, ratePercent: index / 100 }))
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF, maxFacts: 200 }, contextQueryService({
      queryFundingRateHistory: async () => ({ state: 'available', asOf: AS_OF, btc: points, eth: points })
    }))

    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.facts).toHaveLength(160)
    expect(new Set(result.facts.map(fact => fact.factId)).size).toBe(160)
    expect(result.caveats).toContain('max-items-truncated')
  })

  it('returns a bounded error when the safe projection exceeds 256 KiB', async () => {
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
      getSourceHealth: async () => sourceHealthEnvelope(Array.from({ length: 5000 }, (_, index) => ({
        ...sourceCoverage(`safe-source-${index}-${'x'.repeat(80)}`, 'fresh', 1)
      })))
    }))

    expect(result).toEqual({ state: 'unavailable', errorCode: 'analysis-context-too-large' })
  })

  it('does not leak raw provider errors into a successful or failed context result', async () => {
    const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
      queryFundingRateHistory: async () => { throw new Error('https://secret.example.test/?token=raw /Users/private/provider.json') },
      getSourceHealth: async () => { throw new Error('raw provider body') }
    }))

    expect(JSON.stringify(result)).not.toMatch(/https?:\/\/|\/Users\/|token=raw|provider\.json|raw provider body/i)
    expect(result.state).toBe('available')
  })

  it('prints a safe MI-A03 context marker', () => {
    const marker = formatMarketAnalysisContextAcceptanceMarker({ domains: 5, facts: 4, missing: 2, bytes: 1234, containsSourceUrl: false })
    console.log(marker)
    expect(marker).toBe('{"marker":"MI_ANALYSIS_ACCEPTANCE","package":"MI-A03","event":"context-tool","status":"pass","details":{"domains":["macro","capital","sentiment","funding","cross-asset"],"facts":4,"missing":2,"bytes":1234,"containsSourceUrl":false}}')
    expect(marker).not.toMatch(/https?:\/\/|\/Users\/|api[_-]?key|token|prompt|raw/i)
  })
})

/**
 * The cross-asset snapshots the projection reads. Field-complete enough for the projection; the
 * strict `parseCrossAssetSnapshot` boundary is covered by `publicQueryService.test.ts`.
 */
function crossAssetSnapshotFor(range: '1h' | '24h' | '7d'): CrossAssetSnapshot {
  const lookback = range === '1h' ? 3 : range === '24h' ? 24 : 72
  // 曲线是真的按节拍排的：收益窗口按**点数**回看（1h/24h 五分钟一根、7d 每小时一根），
  // 所有点挤在同一个时刻的曲线不是一条曲线——投影会（正确地）不认它。
  const strideMs = range === '7d' ? 3_600_000 : 300_000
  const endMs = Date.parse(AS_OF)
  const curve = (step: number) => Array.from({ length: lookback + 1 }, (_, index) => ({
    at: new Date(endMs - (lookback - index) * strideMs).toISOString(),
    returnPercent: index * step
  }))
  const metric = { state: 'available' as const, value: 2 }
  return {
    schemaVersion: 1, mode: 'historical' as const, servedAt: AS_OF, asOf: AS_OF, analysisEnd: AS_OF, windowStart: AS_OF, range,
    indexSource: 'real' as const,
    correlations: { indexBtc: { ...metric, sampleCount: lookback, expectedCount: lookback }, indexEth: { ...metric, sampleCount: lookback, expectedCount: lookback } },
    relativeReturns: { btcMinusIndex: metric, ethMinusBtc: metric },
    historyCoverage: { btc: { count: lookback, expectedCount: lookback, complete: true }, eth: { count: lookback, expectedCount: lookback, complete: true }, index: { count: lookback, expectedCount: lookback, complete: true } },
    curves: { btc: curve(0.1), eth: curve(0.05), index: curve(0.02) },
    closedReturns: { btc: { '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric }, eth: { '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric }, index: { '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric } }
  }
}

it('reports the macro domain as unavailable when the calendar cannot be read, never as "nothing happened"', async () => {
  const result = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: AS_OF }, contextQueryService({
    queryMacroEconomicCalendarMonth: async () => ({ state: 'unavailable', failureCode: 'calendar-query-unavailable' }),
    // 读失败：既不是「读到了但为空」，也不是「没有事件」。
    queryMarketCalendarMonth: () => { throw new Error('calendar-view-unavailable') }
  }))

  expect(result.state).toBe('available')
  if (result.state !== 'available') return
  const macro = result.domainAccess.find(domain => domain.domain === 'macro')
  expect(macro?.queryState).toBe('unavailable')
  expect(macro?.caveats).toContain(MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarUnavailable)
  expect(macro?.caveats).not.toContain(MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarEmpty)
})
