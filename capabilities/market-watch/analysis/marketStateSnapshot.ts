import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import type { AgentEvidenceRef, EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { prepareSnapshot } from '@platform/ai/analysis-run/run/snapshotPreparation'
import { fact, mergeDomainObservation, observation, type AnalysisDomain, type MarketAnalysisDomainObservation } from '@capabilities/shared-contracts'
import {
  MARKET_ANALYSIS_CONTEXT_CAVEATS,
  type AgentFact
} from '@capabilities/briefing/browser'
import {
  MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS,
  assessMarketCalendarSurprise,
  calendarFactMetricNames,
  eventWatchAnalysisVocabulary,
  marketCalendarPublicPolicy,
  type MarketCalendarPage
} from '@capabilities/event-watch/browser'
import {
  readAnalysisCalendarMonth,
  type MacroCalendarProviderObservationSet
} from '@capabilities/event-watch'

import type { CrossAssetRange, CrossAssetSnapshot } from '../contracts/crossAssetObservationContracts'
import type { MacroMarketSnapshot } from '../macro-market/macroMarketSnapshotQuery'
import type { MarketDivergenceResult } from '../contracts/marketDivergence'
import { crossAssetAnalysisRanges } from '../cross-asset/crossAssetAnalysisWindows'
import { readCrossAssetSnapshots } from '../public-query/crossAssetDiagnostics'
import { crossAssetCaveatsOf } from '../public-query/crossAssetDomainCaveats'
import { projectCrossAsset } from '../public-query/crossAssetFactProjection'
import { projectMacroMarket } from './marketStateMacroMarketProjection'

/**
 * 市场状态快照的读口装配（§4.1.14 裁定 C：本能力 + dependsOn 公开入口）。
 *
 * 运行时由产品/平台装配在启动时经 `configureMarketWatchRuntime` 注入一次；未配置抛
 * `analysis-read-runtime-unconfigured`，绝不静默返回空快照。本能力自己拥有跨资产、宏观市场
 * （美元/黄金）、背离读口；日历来自 dependsOn 的 event-watch 公开读口。
 *
 * 说明：资金/情绪/持仓/宏观利率是反向依赖 market-watch 的能力，按 C 的依赖方向不能由本包
 * 反向 import；本 Snapshot 只装市场状态两档题面要读的本域与日历事实，其余域写入
 * missingDomains，产品装配后续按各能力 base 快照合并/替换时再收口。
 */

export type MarketStateReadPorts = Readonly<{
  queryCrossAssetSnapshot: (
    input: Readonly<{ range: CrossAssetRange; asOf: string; knowledgeAt: string }>
  ) => Promise<CrossAssetSnapshot | undefined>
  getCrossAssetQueryFailure?: () => string | null
  queryMacroMarketSnapshot: () => MacroMarketSnapshot | undefined
  queryMarketCalendarMonth: (input: unknown) => MarketCalendarPage
  queryMarketDivergence?: (input: Readonly<{ asOf: string }>) => Promise<MarketDivergenceResult>
}>

export type MarketStateRuntimePorts = Readonly<{
  now: () => string
  idFactory: () => string
  schemaVersion: EvidenceSnapshot['schemaVersion']
  policyVersion: string
  reads: MarketStateReadPorts
}>

let configuredRuntime: MarketStateRuntimePorts | undefined

/** 产品/平台装配在启动时调用一次；传 `undefined` 只供用例清理。 */
export function configureMarketWatchRuntime(ports: MarketStateRuntimePorts | undefined): void {
  configuredRuntime = ports
}

export function marketWatchRuntimeConfigured(): boolean {
  return configuredRuntime !== undefined
}

const UNCONFIGURED_ERROR = 'analysis-read-runtime-unconfigured'
const PANEL_DOMAINS: readonly AnalysisDomain[] = Object.freeze(['macro', 'capital', 'sentiment', 'funding', 'cross-asset'])
const CONTEXT_FACT_DOMAIN_ORDER: readonly AnalysisDomain[] = Object.freeze(['macro', 'cross-asset', 'capital', 'sentiment', 'funding'])
const CALENDAR_ROWS = 32

function hashIdentity(value: unknown): string {
  let serialized = ''
  try { serialized = JSON.stringify(value) } catch { serialized = 'unavailable' }
  let hash = 2166136261
  for (let index = 0; index < serialized.length; index += 1) {
    hash = Math.imul(hash ^ serialized.charCodeAt(index), 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** 与产品上下文同一套证据身份（只有缺 evidenceRefId 的事实才补）。 */
function attachQueryEvidence(facts: AgentFact[], evidenceRefs: Map<string, AgentEvidenceRef>, asOf: string): void {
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

function calendarSubjectIsAKind(family: string): boolean {
  return (marketCalendarPublicPolicy.kinds as readonly string[]).includes(family)
}

function blankToUndefined(value: string): string | undefined {
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function addCalendarFacts(
  provider: MacroCalendarProviderObservationSet | undefined,
  asOf: string,
  facts: AgentFact[],
  evidenceRefs: Map<string, AgentEvidenceRef>,
  caveats: Set<string>,
  observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>
): void {
  for (const caveat of provider?.caveats ?? []) caveats.add(caveat)
  const events = (provider?.observations ?? []).slice(0, CALENDAR_ROWS)
  if (events.length === 0) {
    const readable = provider?.readState === 'available'
    const code = readable ? MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarEmpty : MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarUnavailable
    observations.macro = mergeDomainObservation(observations.macro, observation(readable ? 'empty' : 'unavailable', readable ? 'missing' : 'unavailable', 0, 0, [code]))
    caveats.add(code)
    return
  }
  let factCount = 0
  for (const event of events) {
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
    const subjectLabel = calendarSubjectIsAKind(event.eventFamily)
      ? eventWatchAnalysisVocabulary.eventName[event.titleKey as keyof typeof eventWatchAnalysisVocabulary.eventName]
        ?? blankToUndefined(event.titleKey)
      : undefined
    const add = (metric: string, value: string | number | null, unit: string | null = null): void => {
      facts.push(fact('macro', event.eventFamily, metric, value, unit, sourceId, event.publishedAt ?? event.detectedAt, asOf, 'comparable', event.eventKey,
        { identityFromEventOnly: true, ...(subjectLabel ? { subjectLabel } : {}) }))
      facts[facts.length - 1] = { ...facts[facts.length - 1]!, evidenceRefId }
      factCount += 1
    }
    add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.eventName, event.titleKey)
    add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.lifecycleState, event.lifecycleState)
    add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.scheduledDate, event.scheduledDate, 'date')
    if (event.scheduledAt) add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.scheduledAt, event.scheduledAt, 'UTC')
    if (event.officialReleaseDate) add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.officialReleaseDate, event.officialReleaseDate, 'date')
    if (event.importance !== undefined) add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.importance, event.importance)
    const names = calendarFactMetricNames(event.valueSources)
    if (event.actual) add(names.actual, event.actual.displayValue, event.actual.unit ?? null)
    if (event.previous) add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.previous, event.previous.displayValue, event.previous.unit ?? null)
    if (event.consensus) add(names.consensus, event.consensus.displayValue, event.consensus.unit ?? null)
    const surprise = assessMarketCalendarSurprise(event.actual, event.consensus)
    if (surprise.presentation) add(names.surprise, surprise.presentation.value, surprise.presentation.unit)
    else if (event.actual && event.consensus) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.providerSurpriseNotComparable)
    if (event.consensusState === 'unavailable') caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarConsensusUnavailable)
    if (names.readerEntered) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.readerEnteredValue)
    for (const eventCaveat of event.caveats) caveats.add(eventCaveat)
  }
  if (factCount === 0) {
    observations.macro = mergeDomainObservation(observations.macro, observation('empty', 'missing', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarEmpty]))
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarEmpty)
    return
  }
  observations.macro = mergeDomainObservation(observations.macro, observation('available', 'fresh', factCount, factCount, []))
}

const DIVERGENCE_ANCHOR_SOURCE: Readonly<Record<string, string>> = {
  'liquidity-leverage': 'defillama-stablecoins',
  'flows-price': '0xrouter',
  'narrative-price': 'fear-greed'
}

function pushDivergenceFacts(
  domain: AnalysisDomain,
  divergence: MarketDivergenceResult | undefined,
  asOf: string,
  facts: AgentFact[],
  pairs: readonly string[]
): number {
  if (!divergence || divergence.state !== 'available') return 0
  if (divergence.escalated) {
    facts.push(fact(domain, 'divergence', 'divergence-escalation', divergence.rows.length, null, 'market-divergence', divergence.asOf, asOf, 'comparable', 'escalation', { identityFromEventOnly: true }))
  }
  let count = 0
  for (const row of divergence.rows) {
    if (!pairs.includes(row.pairId)) continue
    const oldest = row.legs.reduce<string>((instant, leg) => (leg.observedAt < instant ? leg.observedAt : instant), row.legs[0]!.observedAt)
    facts.push(fact(domain, 'divergence', `divergence-${row.pairId}`, row.direction, null, DIVERGENCE_ANCHOR_SOURCE[row.pairId] ?? 'market-divergence', oldest, asOf, 'comparable', row.pairId, { identityFromEventOnly: true }))
    count += 1
  }
  return count + (divergence.escalated ? 1 : 0)
}

function sortFacts(facts: readonly AgentFact[]): readonly AgentFact[] {
  return [...facts].sort((left, right) =>
    CONTEXT_FACT_DOMAIN_ORDER.indexOf(left.domain) - CONTEXT_FACT_DOMAIN_ORDER.indexOf(right.domain)
    || (right.observedAt ?? '').localeCompare(left.observedAt ?? '')
    || left.factId.localeCompare(right.factId))
}

export async function buildMarketStateSnapshot(input: AnalysisRunContext): Promise<EvidenceSnapshot> {
  const runtime = configuredRuntime
  if (runtime === undefined) throw new Error(UNCONFIGURED_ERROR)
  const asOf = input.now
  const eventGroupId = input.run.eventGroupId
  const reads = runtime.reads
  const facts: AgentFact[] = []
  const evidenceRefs = new Map<string, AgentEvidenceRef>()
  const caveats = new Set<string>()
  const observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>> = {}

  // 1) 跨资产窗口与相对强弱（本包公开入口）。
  const read = await readCrossAssetSnapshots({
    ranges: crossAssetAnalysisRanges,
    asOf,
    query: range => reads.queryCrossAssetSnapshot({ range, asOf, knowledgeAt: asOf })
  })
  projectCrossAsset(read.snapshots, asOf, facts, caveats, observations)
  crossAssetCaveatsOf({
    caveats, snapshots: [...read.snapshots.values()], asOf,
    failure: reads.getCrossAssetQueryFailure?.() ?? read.failure,
    log: () => {}
  })

  // 2) 宏观市场（美元/黄金；本包数据源，投影与 macro-research 公开投影同码）。
  projectMacroMarket(reads.queryMacroMarketSnapshot(), asOf, facts, caveats, observations)

  // 3) 日历（event-watch 公开读口）。
  const calendar = readAnalysisCalendarMonth(reads.queryMarketCalendarMonth, { month: asOf.slice(0, 7), asOf })
  addCalendarFacts(calendar, asOf, facts, evidenceRefs, caveats, observations)

  // 4) 背离组合（本包读口；进入其最慢腿所属的域，与产品上下文一致）。
  if (reads.queryMarketDivergence !== undefined) {
    let divergence: MarketDivergenceResult | undefined
    try { divergence = await reads.queryMarketDivergence({ asOf }) } catch { divergence = undefined }
    const capitalCount = pushDivergenceFacts('capital', divergence, asOf, facts, ['liquidity-leverage', 'flows-price'])
    const sentimentCount = pushDivergenceFacts('sentiment', divergence, asOf, facts, ['narrative-price'])
    if (capitalCount > 0 && observations.capital === undefined) {
      observations.capital = observation('available', 'fresh', capitalCount, 0, [])
    }
    if (sentimentCount > 0 && observations.sentiment === undefined) {
      observations.sentiment = observation('available', 'fresh', sentimentCount, 0, [])
    }
  }

  attachQueryEvidence(facts, evidenceRefs, asOf)
  const missingDomains = PANEL_DOMAINS.filter(domain => observations[domain]?.queryState !== 'available')
  if (missingDomains.some(domain => domain === 'capital' || domain === 'sentiment' || domain === 'funding')) {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable)
  }

  const context = {
    profileId: 'crypto-market-analysis-v1',
    asOf,
    dataCutoff: asOf,
    facts: sortFacts(facts),
    missingDomains,
    caveats: [...caveats].sort(),
    evidenceRefs: [...evidenceRefs.values()]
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

export const marketStateSnapshotDomains: readonly string[] = Object.freeze([...PANEL_DOMAINS])

export const marketStateSnapshotReadCapabilities: readonly string[] = Object.freeze(['market-watch', 'event-watch'])
