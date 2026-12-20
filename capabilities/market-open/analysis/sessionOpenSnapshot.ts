import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import type { AgentEvidenceRef, AgentFact, EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { prepareSnapshot } from '@platform/ai/analysis-run/run/snapshotPreparation'
import { fact, observation, type AnalysisDomain, type MarketAnalysisDomainObservation } from '@capabilities/shared-contracts'
import { crossAssetAnalysisRanges, readCrossAssetSnapshots, projectCrossAsset } from '@capabilities/market-watch'
import type { CrossAssetRange, CrossAssetSnapshot } from '@capabilities/market-watch/browser'
import { projectFundingDomain, type FundingDomainQueryService } from '@capabilities/derivatives'
import { computeEtfCumulativeFlow, type CapitalConditionsSnapshotResult } from '@capabilities/funds-ledger'
import { projectSentiment, readSentimentLegs, type SentimentLegService } from '@capabilities/sentiment'
import {
  MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS,
  readAnalysisCalendarMonth,
  type MacroCalendarProviderObservation,
  type MarketCalendarPage
} from '@capabilities/event-watch'

import { sessionOpenReadingCapabilities } from './sessionOpenReadings'

/**
 * 盘口快照的读口装配（§4.1.14 裁定 C：能力经「本能力 + dependsOn 公开入口」取数）。
 *
 * 运行时实例由产品/平台装配在启动时经 `configureMarketOpenRuntime` 注入一次；没配就抛
 * `analysis-read-runtime-unconfigured`，绝不静默返回空快照。盘口自己不拥有数据源：
 * 行情窗口、持仓与费率、ETF 净流、情绪与偏斜、日历事件全部来自五个 `dependsOn` 能力的
 * 公开入口（`readCrossAssetSnapshots` / `projectCrossAsset`、`projectFundingDomain`、
 * `computeEtfCumulativeFlow`、`readSentimentLegs` / `projectSentiment`、`readAnalysisCalendarMonth`）。
 *
 * 事实集是盘口五问白名单要读的那几组指标；它不是产品那套跨档位通用上下文的替代品，而是
 * 盘口档自己的快照。产品通用上下文仍含宏观利率等其它域事实，两套在字段层面尚未对齐（见组内汇报）。
 */

export type MarketOpenReadPorts = Readonly<{
  queryCrossAssetSnapshot: (
    input: Readonly<{ range: CrossAssetRange; asOf: string; knowledgeAt: string }>
  ) => Promise<CrossAssetSnapshot | undefined>
  funding: FundingDomainQueryService
  queryCapitalConditionsSnapshot: (input: Readonly<{ asOf: string }>) => Promise<CapitalConditionsSnapshotResult>
  sentiment: SentimentLegService
  queryMarketCalendarMonth: (input: unknown) => MarketCalendarPage
}>

export type MarketOpenRuntimePorts = Readonly<{
  now: () => string
  idFactory: () => string
  schemaVersion: EvidenceSnapshot['schemaVersion']
  policyVersion: string
  reads: MarketOpenReadPorts
}>

let configuredRuntime: MarketOpenRuntimePorts | undefined

/** 产品/平台装配在启动时调用一次；传 `undefined` 只供用例清理。 */
export function configureMarketOpenRuntime(ports: MarketOpenRuntimePorts | undefined): void {
  configuredRuntime = ports
}

export function marketOpenRuntimeConfigured(): boolean {
  return configuredRuntime !== undefined
}

const UNCONFIGURED_ERROR = 'analysis-read-runtime-unconfigured'

/** 事实与证据引用共用的缺口码（与产品快照的 caveat 闭集同名）。 */
const OPEN_CAVEATS = Object.freeze({
  queryUnavailable: 'query-unavailable',
  queryEmpty: 'query-empty',
  notComparable: 'not-comparable',
  optionSkewUnavailable: 'option-skew-unavailable',
  optionSkewCoverageShort: 'option-skew-coverage-short',
  queryStale: 'query-stale',
  fearGreedSeriesUnavailable: 'fear-greed-series-unavailable',
  fearGreedBandStreakWindowCapped: 'fear-greed-band-streak-window-capped',
  macroCalendarUnavailable: 'macro-calendar-unavailable',
  macroCalendarEmpty: 'macro-calendar-empty'
})

const PANEL_DOMAINS: readonly AnalysisDomain[] = Object.freeze(['macro', 'cross-asset', 'capital', 'sentiment', 'funding'])

type RuntimeObservations = Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>

function attachQueryEvidence(facts: AgentFact<AnalysisDomain>[], evidenceRefs: Map<string, AgentEvidenceRef>, asOf: string): void {
  for (let index = 0; index < facts.length; index += 1) {
    const entry = facts[index]
    if (!entry || entry.evidenceRefId) continue
    const evidenceRefId = `query:${entry.sourceId}:${entry.domain}:${entry.subject}:${entry.metric}:${entry.observedAt ?? asOf}:${index}`
    const excerptHash = `query-${hashIdentity({
      sourceId: entry.sourceId, subject: entry.subject, metric: entry.metric,
      observedAt: entry.observedAt, value: entry.value
    })}`
    facts[index] = { ...entry, evidenceRefId }
    if (!evidenceRefs.has(evidenceRefId)) {
      evidenceRefs.set(evidenceRefId, {
        evidenceRefId,
        sourceId: entry.sourceId,
        sourceLabel: entry.sourceLabel,
        itemId: null,
        occurredAt: entry.observedAt,
        publishedAt: entry.observedAt,
        detectedAt: entry.observedAt,
        computedAt: asOf,
        visibleAt: asOf,
        excerptHash,
        ...(entry.sourceUrl ? { sourceUrl: entry.sourceUrl } : {})
      })
    }
  }
}

/** 与产品上下文同一套证据身份哈希（FNV-1a 32 位）。 */
function hashIdentity(value: unknown): string {
  let serialized = ''
  try { serialized = JSON.stringify(value) } catch { serialized = 'unavailable' }
  let hash = 2166136261
  for (let index = 0; index < serialized.length; index += 1) {
    hash = Math.imul(hash ^ serialized.charCodeAt(index), 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

const CALENDAR_ROWS = 16

function addCalendarFacts(
  observations: readonly MacroCalendarProviderObservation[],
  asOf: string,
  facts: AgentFact<AnalysisDomain>[],
  evidenceRefs: Map<string, AgentEvidenceRef>,
  caveats: Set<string>
): boolean {
  let factCount = 0
  for (const event of observations.slice(0, CALENDAR_ROWS)) {
    if (!event.detectedAt || event.detectedAt > asOf || event.providerIds.length === 0) continue
    const sourceId = event.providerIds[0]!
    const evidenceRefId = `macro-calendar:${sourceId}:${event.eventKey}`
    if (!evidenceRefs.has(evidenceRefId)) {
      evidenceRefs.set(evidenceRefId, {
        evidenceRefId, sourceId, sourceLabel: sourceId, itemId: event.eventKey,
        occurredAt: event.scheduledAt ?? event.publishedAt ?? event.detectedAt,
        publishedAt: event.publishedAt ?? null,
        detectedAt: event.detectedAt, computedAt: asOf, visibleAt: asOf,
        excerptHash: `macro-${hashIdentity({
          eventKey: event.eventKey, detectedAt: event.detectedAt,
          actual: event.actual?.displayValue ?? null, previous: event.previous?.displayValue ?? null
        })}`
      })
    }
    const add = (metric: string, value: string | number | null, unit: string | null = null): void => {
      facts.push(fact<AnalysisDomain>('macro', event.eventFamily, metric, value, unit, sourceId,
        event.publishedAt ?? event.detectedAt, asOf, 'comparable', event.eventKey,
        { identityFromEventOnly: true }))
      facts[facts.length - 1] = { ...facts[facts.length - 1]!, evidenceRefId }
      factCount += 1
    }
    add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.eventName, event.titleKey)
    add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.scheduledDate, event.scheduledDate, 'date')
    if (event.scheduledAt) add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.scheduledAt, event.scheduledAt, 'UTC')
    if (event.importance !== undefined) add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.importance, event.importance)
  }
  if (factCount === 0) {
    caveats.add(OPEN_CAVEATS.macroCalendarEmpty)
    return false
  }
  return true
}

function addEtfFacts(
  result: CapitalConditionsSnapshotResult | undefined,
  asOf: string,
  facts: AgentFact<AnalysisDomain>[],
  caveats: Set<string>
): boolean {
  if (result === undefined || result.state === 'unavailable') {
    caveats.add(OPEN_CAVEATS.queryUnavailable)
    return false
  }
  const etf = result.etf
  if (result.state === 'empty' || etf === undefined || etf.state !== 'available') {
    caveats.add(OPEN_CAVEATS.queryUnavailable)
    return false
  }
  let count = 0
  for (const asset of [etf.btc, etf.eth]) {
    const rows = asset.rows.slice(-5)
    for (const row of rows) {
      facts.push(fact<AnalysisDomain>('capital', asset.asset, 'etf-net-flow-usd', row.netFlowUsd, 'USD',
        etf.sourceId, row.observedAt, asOf, 'comparable', row.tradingDate))
      count += 1
    }
    const windows = computeEtfCumulativeFlow(asset.rows, [5, 20])
    const newest = asset.rows.at(-1)
    if (windows === undefined || newest === undefined) continue
    for (const window of windows) {
      if (!window.complete) continue
      facts.push(fact<AnalysisDomain>('capital', asset.asset, `etf-net-flow-${window.windowDays}d-usd`, window.netFlowUsd, 'USD',
        etf.sourceId, newest.observedAt, asOf, 'comparable', `${window.windowDays}d`))
      count += 1
    }
  }
  if (count === 0) caveats.add(OPEN_CAVEATS.queryEmpty)
  return count > 0
}

export async function buildSessionOpenSnapshot(input: AnalysisRunContext): Promise<EvidenceSnapshot> {
  const runtime = configuredRuntime
  if (runtime === undefined) throw new Error(UNCONFIGURED_ERROR)
  const asOf = input.now
  const eventGroupId = input.run.eventGroupId
  const reads = runtime.reads
  const facts: AgentFact<AnalysisDomain>[] = []
  const evidenceRefs = new Map<string, AgentEvidenceRef>()
  const caveats = new Set<string>()
  const observations: RuntimeObservations = {}

  // 1) 跨资产（market-watch 公开入口）：价格窗口与相对强弱。
  const crossAsset = await readCrossAssetSnapshots({
    ranges: crossAssetAnalysisRanges,
    asOf,
    query: range => reads.queryCrossAssetSnapshot({ range, asOf, knowledgeAt: asOf })
  })
  projectCrossAsset(crossAsset.snapshots, asOf, facts, caveats, observations)

  // 2) 合约持仓与费率（derivatives 公开入口）。
  await projectFundingDomain({ queryService: reads.funding, asOf, facts, caveats, observations })

  // 3) ETF 净流（funds-ledger 公开入口的累计窗口计算）。
  const capitalCount = facts.filter(entry => entry.domain === 'capital').length
  const etfOk = addEtfFacts(await reads.queryCapitalConditionsSnapshot({ asOf }), asOf, facts, caveats)
  observations.capital = etfOk
    ? observation('available', 'fresh', facts.filter(entry => entry.domain === 'capital').length - capitalCount, 0, [])
    : observation('unavailable', 'unavailable', 0, 0, [OPEN_CAVEATS.queryUnavailable])

  // 4) 情绪与期权偏斜（sentiment 公开入口）。
  const legs = await readSentimentLegs(reads.sentiment, asOf, async (read) => {
    try { return await read() } catch { return undefined }
  })
  projectSentiment(legs.index, legs.indexSeries, legs.skew, asOf, facts, caveats, observations, {
    fact: (domain, subject, metric, value, unit, sourceId, observedAt, snapshotAsOf, comparability, identitySuffix, options) =>
      fact(domain, subject, metric, value, unit, sourceId, observedAt, snapshotAsOf, comparability, identitySuffix, options),
    pushDivergenceFacts: () => 0,
    observation: (queryState, freshness, factCount, evidenceCount, observationCaveats) => ({
      queryState, freshness, factCount, evidenceCount, caveats: observationCaveats
    }),
    caveats: OPEN_CAVEATS
  })

  // 5) 24 小时日历事件（event-watch 公开入口）。
  const calendar = readAnalysisCalendarMonth(reads.queryMarketCalendarMonth, { month: asOf.slice(0, 7), asOf })
  for (const caveat of calendar.caveats) caveats.add(caveat)
  const calendarBefore = facts.filter(entry => entry.domain === 'macro').length
  const calendarOk = addCalendarFacts(calendar.observations, asOf, facts, evidenceRefs, caveats)
  const calendarCount = facts.filter(entry => entry.domain === 'macro').length - calendarBefore
  if (!calendarOk) {
    observations.macro = observation('unavailable', 'unavailable', 0, 0, [OPEN_CAVEATS.macroCalendarUnavailable])
    caveats.add(OPEN_CAVEATS.macroCalendarUnavailable)
  } else {
    observations.macro = observation('available', 'fresh', calendarCount, calendarCount, [])
  }

  attachQueryEvidence(facts, evidenceRefs, asOf)
  const missingDomains = PANEL_DOMAINS.filter(domain => observations[domain]?.queryState !== 'available')
  for (const domain of PANEL_DOMAINS) {
    const state = observations[domain]
    // 没跑到或读不到：保留具名缺口，不把缺失洗成「确实没有」。
    if (state === undefined) {
      caveats.add(OPEN_CAVEATS.queryUnavailable)
    } else if (state.queryState === 'unavailable' || state.queryState === 'missing') {
      for (const caveat of state.caveats) caveats.add(caveat)
    }
  }

  const context = {
    profileId: 'crypto-market-analysis-v1',
    asOf,
    dataCutoff: asOf,
    facts: [...facts].sort((left, right) => left.domain.localeCompare(right.domain) || left.factId.localeCompare(right.factId)),
    missingDomains,
    caveats: [...caveats].sort(),
    evidenceRefs: [...evidenceRefs.values()].sort((left, right) => left.evidenceRefId.localeCompare(right.evidenceRefId))
  }
  const prepared = await prepareSnapshot({
    listSnapshots: () => [],
    readItems: () => [],
    buildContext: async () => context,
    enrichEventEvidence: async value => value,
    enrichNewsSentiment: async value => value,
    enrichTriggeredNews: async value => ({ context: value })
  }, { eventGroupId, asOf })
  if ('state' in prepared) throw new Error(prepared.errorCode)

  return Object.freeze({
    id: runtime.idFactory(),
    schemaVersion: runtime.schemaVersion,
    eventGroupId,
    asOf: prepared.context.asOf,
    dataCutoff: prepared.context.dataCutoff,
    snapshotHash: prepared.snapshotHash,
    profileId: prepared.context.profileId,
    facts: prepared.context.facts,
    missingDomains: prepared.context.missingDomains,
    caveats: prepared.context.caveats,
    evidenceRefs: prepared.context.evidenceRefs,
    sourceHealth: [],
    createdAt: runtime.now(),
    policyVersion: runtime.policyVersion
  })
}

/** 盘口快照的事实域（与产品快照同一组五域）；读数归属见 `sessionOpenReadings.ts`。 */
export const sessionOpenSnapshotDomains: readonly string[] = Object.freeze([...PANEL_DOMAINS])

/** 这份快照至少应覆盖的读数能力（供装配核对 dependsOn 与读口一致）。 */
export const sessionOpenSnapshotReadCapabilities: readonly string[] = sessionOpenReadingCapabilities
