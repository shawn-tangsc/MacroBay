import type { AgentEvidenceRef, AgentFact } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import {
  MARKET_ANALYSIS_CONTEXT_CAVEATS,
  MARKET_ANALYSIS_CONTEXT_SCHEMA_VERSION,
  MARKET_ANALYSIS_CONTRACT_POLICY,
  MARKET_ANALYSIS_ERROR_CODES,
  MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS,
  MARKET_ANALYSIS_POLICY_PATH_SOURCE_ID,
  type AnalysisDomain,
  type MarketAnalysisContextAvailable,
  type SourceHealthFlag
} from '@capabilities/briefing/browser'
import {
  fact,
  observation,
  safeProject,
  safeQuery,
  type MarketAnalysisDomainObservation
} from '@capabilities/shared-contracts'
import { MARKET_ANALYSIS_CONTEXT_FACT_BUDGET } from '@platform/ai/analysis-run/run/contextPolicy'
import {
  crossAssetAnalysisRanges,
  crossAssetCaveatsOf,
  projectCrossAsset,
  readCrossAssetSnapshots
} from '@capabilities/market-watch'
import type { MarketDivergenceResult } from '@capabilities/market-watch/browser'
import { projectFundingDomain } from '@capabilities/derivatives'
import { computeEtfCumulativeFlow } from '@capabilities/funds-ledger'
import { projectSentiment, readSentimentLegs } from '@capabilities/sentiment'
import { marketCalendarObservationPolicy, readAnalysisCalendarMonth } from '@capabilities/event-watch'
import type { MacroCalendarProviderObservationSet } from '@capabilities/event-watch'
import type {
  AgentSafeEvidenceRef,
  MarketIntelligenceQueryResult,
  SourceCoverageAsOf,
  SourceHealthData
} from '@capabilities/intelligence/browser'
import { projectMacroMarket } from '../public-query/macroMarketFactProjection'
import { projectMacroRates } from '../public-query/macroRatesFactProjection'
import { projectPolicyPath } from '../public-query/policyPathFactProjection'
import { applyMacroFactCap } from '../public-query/macroFactBudget'
import { projectMacroSnapshotCalendar } from './macroSnapshotCalendar'
import type { MacroResearchReadPorts } from './macroSnapshotPorts'
import { applyReservedFacts } from './impactDisclosurePolicy'

type RuntimeObservations = Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>

/**
 * macro-research 分析快照的五域上下文（产品 `buildMarketAnalysisContext` 的同一组投影与顺序）。
 *
 * 宏观域四路全是本包与 dependsOn 公开入口：日历（event-watch）、美元黄金与利率（本包公开投影）、
 * 政策路径（本包公开投影）；其余四域分别走 market-watch / funds-ledger / sentiment / derivatives
 * 的公开入口。预算、域顺序、缺口与证据身份与产品逐项同口径。
 */
const MATRIX_DOMAIN_ORDER: readonly AnalysisDomain[] = ['macro', 'capital', 'sentiment', 'funding', 'cross-asset']
const CONTEXT_FACT_DOMAIN_ORDER: readonly AnalysisDomain[] = ['macro', 'cross-asset', 'capital', 'sentiment', 'funding']

function hashEvidenceIdentity(value: unknown): string {
  let serialized = ''
  try { serialized = JSON.stringify(value) } catch { serialized = 'unavailable' }
  let hash = 2166136261
  for (let index = 0; index < serialized.length; index += 1) {
    hash = Math.imul(hash ^ serialized.charCodeAt(index), 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function attachQueryEvidence(
  facts: AgentFact<AnalysisDomain>[],
  evidenceRefs: Map<string, AgentEvidenceRef>,
  asOf: string
): void {
  for (let index = 0; index < facts.length; index += 1) {
    const entry = facts[index]
    if (!entry || entry.evidenceRefId) continue
    const evidenceRefId = `query:${entry.sourceId}:${entry.domain}:${entry.subject}:${entry.metric}:${entry.observedAt ?? asOf}:${index}`
    const excerptHash = `query-${hashEvidenceIdentity({
      sourceId: entry.sourceId, subject: entry.subject, metric: entry.metric,
      observedAt: entry.observedAt, value: entry.value
    })}`
    facts[index] = { ...entry, evidenceRefId }
    if (!evidenceRefs.has(evidenceRefId)) {
      evidenceRefs.set(evidenceRefId, {
        evidenceRefId, sourceId: entry.sourceId, sourceLabel: entry.sourceLabel, itemId: null,
        occurredAt: entry.observedAt, publishedAt: entry.observedAt, detectedAt: entry.observedAt,
        computedAt: asOf, visibleAt: asOf, excerptHash,
        ...(entry.sourceUrl ? { sourceUrl: entry.sourceUrl } : {})
      })
    }
  }
}

const divergenceAnchorSource: Readonly<Record<string, string>> = {
  'liquidity-leverage': 'defillama-stablecoins',
  'flows-price': '0xrouter',
  'narrative-price': 'fear-greed'
}

/** 与产品 `pushDivergenceFacts` 同形：每个背离对在定义其窗口的那条腿的域里出一条事实。 */
function pushDivergenceFacts(
  domain: AnalysisDomain,
  divergence: MarketDivergenceResult | undefined,
  asOf: string,
  facts: AgentFact<AnalysisDomain>[],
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
    facts.push(fact(domain, 'divergence', `divergence-${row.pairId}`, row.direction, null, divergenceAnchorSource[row.pairId] ?? 'market-divergence', oldest, asOf, 'comparable', row.pairId, { identityFromEventOnly: true }))
    count += 1
  }
  return count + (divergence.escalated ? 1 : 0)
}

/**
 * 资金面域投影（产品 `projectCapital` 同口径）：funds-ledger 尚未把该投影放进公开入口，
 * 这里按产品现口径保留一份，待 funds-ledger 公开投影后改引它。
 */
function projectCapital(
  result: Awaited<ReturnType<MacroResearchReadPorts['queryCapitalConditionsSnapshot']>> | undefined,
  divergence: MarketDivergenceResult | undefined,
  asOf: string,
  facts: AgentFact<AnalysisDomain>[],
  caveats: Set<string>,
  observations: RuntimeObservations
): void {
  if (!result || result.state === 'unavailable') {
    observations.capital = observation('unavailable', 'unavailable', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable])
    return
  }
  if (result.state === 'empty') {
    observations.capital = observation('empty', 'missing', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty])
    return
  }
  const core = result.coreStablecoins
  const rows: ReadonlyArray<readonly [string, string, number, string]> = [
    ['stablecoins', 'current-usd', core.currentUsd, 'USD'],
    ...([['1d', core.change1dUsd], ['7d', core.change7dUsd], ['30d', core.change30dUsd]] as const)
      .flatMap(([window, value]) => value === undefined ? [] : [['stablecoins', `change-${window}-usd`, value, 'USD'] as const])]
  for (const [subject, metric, value, unit] of rows) {
    facts.push(fact('capital', subject, metric, value, unit, 'defillama-stablecoins', core.observedAt, asOf, 'comparable'))
  }
  let etfFactCount = 0
  if (result.etf.state === 'available') {
    for (const asset of [result.etf.btc, result.etf.eth]) {
      const daily = asset.rows.slice(-5)
      for (const row of daily) {
        facts.push(fact('capital', asset.asset, 'etf-net-flow-usd', row.netFlowUsd, 'USD', result.etf.sourceId, row.observedAt, asOf, 'comparable', row.tradingDate))
        etfFactCount += 1
      }
      const windows = computeEtfCumulativeFlow(asset.rows, [3, 5, 20])
      const newest = asset.rows.at(-1)
      if (windows === undefined || newest === undefined) continue
      for (const window of windows) {
        if (!window.complete) continue
        facts.push(fact('capital', asset.asset, `etf-net-flow-${window.windowDays}d-usd`, window.netFlowUsd, 'USD', result.etf.sourceId, newest.observedAt, asOf, 'comparable', `${window.windowDays}d`))
        etfFactCount += 1
      }
    }
  }
  const caveat = result.etf.state === 'unavailable' ? 'etf-unavailable' : undefined
  if (caveat) caveats.add(caveat)
  const divergenceFactCount = pushDivergenceFacts('capital', divergence, asOf, facts, ['liquidity-leverage', 'flows-price'])
  observations.capital = observation('available', 'fresh', rows.length + etfFactCount + divergenceFactCount, 0, caveat ? [caveat] : [])
}

function isEnvelope(value: unknown): value is MarketIntelligenceQueryResult<unknown> {
  try { return !!value && typeof value === 'object' && 'data' in value && 'evidenceRefs' in value } catch { return false }
}

function isSourceHealthData(value: unknown): value is SourceHealthData {
  try { return !!value && typeof value === 'object' && Array.isArray((value as { sources?: unknown }).sources) } catch { return false }
}

function toSourceHealthFlag(source: SourceCoverageAsOf, asOf: string): SourceHealthFlag {
  const status = source.productionState === 'failed' ? 'failed'
    : source.productionState === 'stale' ? 'degraded'
      : source.productionState === 'disabled' || source.productionState === 'fixture-only' || source.productionState === 'planned' ? 'paused'
        : source.productionState === 'fresh' ? 'healthy' : 'degraded'
  return { sourceId: source.sourceId, status, asOf }
}

function addSafeEvidenceRefs(
  refs: readonly AgentSafeEvidenceRef[] | undefined,
  evidenceRefs: Map<string, AgentEvidenceRef>
): void {
  for (const ref of refs ?? []) {
    if (evidenceRefs.has(ref.evidenceRefId)) continue
    evidenceRefs.set(ref.evidenceRefId, {
      evidenceRefId: ref.evidenceRefId,
      sourceId: ref.sourceId,
      sourceLabel: ref.sourceId,
      itemId: ref.itemId ?? null,
      occurredAt: ref.occurredAt ?? null,
      publishedAt: ref.publishedAt ?? null,
      detectedAt: ref.detectedAt ?? null,
      computedAt: ref.computedAt ?? null,
      visibleAt: ref.visibleAt,
      excerptHash: ref.excerptHash ?? '',
      ...(ref.sourceUrl ? { sourceUrl: ref.sourceUrl } : {})
    })
  }
}

function utf8JsonBytes(value: unknown): number {
  try { return new TextEncoder().encode(JSON.stringify(value)).byteLength } catch { return Number.POSITIVE_INFINITY }
}

function compareObservedAt(left: AgentFact<AnalysisDomain>, right: AgentFact<AnalysisDomain>): number {
  return (right.observedAt ?? '').localeCompare(left.observedAt ?? '')
}

function projectCalendar(
  provider: MacroCalendarProviderObservationSet,
  asOf: string,
  facts: AgentFact<AnalysisDomain>[],
  evidenceRefs: Map<string, AgentEvidenceRef>,
  caveats: Set<string>,
  observations: RuntimeObservations
): void {
  projectMacroSnapshotCalendar(provider, asOf, facts, evidenceRefs, caveats, observations)
  // 一页都没读成：域状态必须是不可用，不能被投影成「这个月没有事件」。
  if (provider.observations.length === 0 && provider.caveats.includes(marketCalendarObservationPolicy.caveats.pageUnavailable)) {
    observations.macro = observation('unavailable', 'unavailable', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarUnavailable])
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarUnavailable)
  }
}

export async function buildMacroAnalysisContext(
  reads: MacroResearchReadPorts,
  input: Readonly<{ eventGroupId: string; asOf: string; triggeredEventKeys?: ReadonlySet<string> }>
): Promise<MarketAnalysisContextAvailable> {
  const asOf = input.asOf
  const facts: AgentFact<AnalysisDomain>[] = []
  const evidenceRefs = new Map<string, AgentEvidenceRef>()
  const caveats = new Set<string>()
  const observations: RuntimeObservations = {}

  // 宏观：日历（event-watch）+ 美元黄金（本包）+ FRED 利率（本包）+ 政策路径（本包）。
  const marketQuery = reads.queryMarketCalendarMonth
  if (marketQuery === undefined) {
    observations.macro = observation('missing', 'missing', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarQueryNotWired])
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarQueryNotWired)
  } else {
    const provider = readAnalysisCalendarMonth(marketQuery, { month: asOf.slice(0, 7), asOf })
    safeProject(() => projectCalendar(provider, asOf, facts, evidenceRefs, caveats, observations),
      observations, 'macro', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable)
  }
  const macroMarket = reads.queryMacroMarketSnapshot
  safeProject(() => projectMacroMarket(macroMarket ? macroMarket() : undefined, asOf, facts, caveats, observations),
    observations, 'macro', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable)
  const macroRates = reads.queryMacroRatesSnapshot
  safeProject(() => projectMacroRates(macroRates ? macroRates() : undefined, asOf, facts, caveats, observations),
    observations, 'macro', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable)
  if (reads.queryPolicyPath !== undefined) {
    const policyRead = await safeQuery(() => reads.queryPolicyPath!({ asOf }))
    safeProject(() => projectPolicyPath(policyRead ?? { state: 'unavailable' }, asOf, facts, caveats, observations),
      observations, 'macro', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable)
  }

  const divergence = reads.queryMarketDivergence === undefined
    ? undefined
    : await safeQuery(() => reads.queryMarketDivergence!({ asOf }))

  // 资金面：稳定币与 ETF 净流（funds-ledger 公开入口的累计窗口计算 + 本快照同口径投影）。
  const capital = await safeQuery(() => reads.queryCapitalConditionsSnapshot({ asOf }))
  safeProject(() => projectCapital(capital, divergence, asOf, facts, caveats, observations),
    observations, 'capital', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable)

  // 情绪：势恐 + 期权偏斜（sentiment 公开入口）。
  const legs = await readSentimentLegs(reads.sentiment, asOf, safeQuery)
  safeProject(() => projectSentiment(legs.index, legs.indexSeries, legs.skew, asOf, facts, caveats, observations, {
    fact: (domain, subject, metric, value, unit, sourceId, observedAt, snapshotAsOf, comparability, identitySuffix, options) =>
      fact<AnalysisDomain>(domain, subject, metric, value, unit, sourceId, observedAt, snapshotAsOf, comparability, identitySuffix, options),
    pushDivergenceFacts: () => pushDivergenceFacts('sentiment', divergence, asOf, facts, ['narrative-price']),
    observation: (queryState, freshness, factCount, evidenceCount, observationCaveats) => ({
      queryState, freshness, factCount, evidenceCount, caveats: observationCaveats
    }),
    caveats: MARKET_ANALYSIS_CONTEXT_CAVEATS
  }), observations, 'sentiment', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable)

  // 合约持仓与费率（derivatives 公开入口）。
  await projectFundingDomain({ queryService: reads.funding, asOf, facts, caveats, observations })

  // 跨资产：价格窗口与相对强弱（market-watch 公开入口）。
  const crossAsset = await readCrossAssetSnapshots({
    ranges: crossAssetAnalysisRanges,
    asOf,
    query: range => reads.queryCrossAssetSnapshot({ range, asOf, knowledgeAt: asOf })
  })
  const snapshots = crossAsset.snapshots
  safeProject(() => projectCrossAsset(snapshots, asOf, facts, caveats, observations),
    observations, 'cross-asset', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable)
  crossAssetCaveatsOf({
    caveats,
    snapshots: [...snapshots.values()],
    asOf,
    failure: reads.getCrossAssetQueryFailure?.() ?? crossAsset.failure,
    log: reads.logDiagnostic ?? (() => undefined)
  })

  attachQueryEvidence(facts, evidenceRefs, asOf)
  for (const domain of MATRIX_DOMAIN_ORDER) {
    const current = observations[domain]
    if (!current) continue
    const evidenceCount = facts.filter(entry => entry.domain === domain && entry.evidenceRefId !== null).length
    observations[domain] = observation(current.queryState, current.freshness, current.factCount, evidenceCount, current.caveats)
  }

  const sourceHealth: SourceHealthFlag[] = []
  const health = reads.getSourceHealth === undefined
    ? undefined
    : await safeQuery(() => reads.getSourceHealth!({ asOf }))
  if (isEnvelope(health) && isSourceHealthData(health.data)) {
    addSafeEvidenceRefs(health.evidenceRefs as readonly AgentSafeEvidenceRef[], evidenceRefs)
    for (const source of health.data.sources) sourceHealth.push(toSourceHealthFlag(source, asOf))
  } else {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.sourceHealthUnavailable)
  }

  const missingDomains = MATRIX_DOMAIN_ORDER.filter(domain => observations[domain]?.queryState !== 'available')
  for (const domain of MATRIX_DOMAIN_ORDER) {
    for (const caveat of observations[domain]?.caveats ?? []) {
      if (caveat !== 'query-not-run' && caveat !== 'domain-not-requested') caveats.add(caveat)
    }
  }

  const sortedFacts = facts.sort((left, right) =>
    CONTEXT_FACT_DOMAIN_ORDER.indexOf(left.domain) - CONTEXT_FACT_DOMAIN_ORDER.indexOf(right.domain)
    || compareObservedAt(left, right)
    || left.factId.localeCompare(right.factId))
  const macroCapped = applyMacroFactCap(sortedFacts, MARKET_ANALYSIS_CONTEXT_FACT_BUDGET.maximumMacroFacts)
  if (macroCapped.truncated) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.maxItemsTruncated)
  const keptFacts = applyReservedFacts(macroCapped.facts, input.triggeredEventKeys ?? new Set(), MARKET_ANALYSIS_CONTRACT_POLICY.maximumCollectionItems,
    undefined, MARKET_ANALYSIS_CONTEXT_FACT_BUDGET.minimumFactsPerDomain)
  if (keptFacts.length < macroCapped.facts.length) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.maxItemsTruncated)
  const policyAvailable = macroCapped.facts.filter(entry => entry.sourceId === MARKET_ANALYSIS_POLICY_PATH_SOURCE_ID).length
  const policyKept = keptFacts.filter(entry => entry.sourceId === MARKET_ANALYSIS_POLICY_PATH_SOURCE_ID).length
  if (policyAvailable > 0 && policyKept < policyAvailable) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.policyPathTruncated)

  const output: MarketAnalysisContextAvailable = {
    state: 'available',
    schemaVersion: MARKET_ANALYSIS_CONTEXT_SCHEMA_VERSION,
    profileId: MARKET_ANALYSIS_CONTRACT_POLICY.dataAccessProfileId,
    eventGroupId: input.eventGroupId,
    asOf,
    dataCutoff: asOf,
    snapshotId: null,
    snapshotHash: null,
    facts: Object.freeze(keptFacts),
    missingDomains: Object.freeze(missingDomains),
    caveats: Object.freeze([...caveats]),
    evidenceRefs: Object.freeze([...evidenceRefs.values()]),
    sourceHealth: Object.freeze(sourceHealth),
    domainAccess: Object.freeze([])
  }
  if (utf8JsonBytes(output) > MARKET_ANALYSIS_CONTRACT_POLICY.maximumModelOutputBytes) {
    throw new Error(MARKET_ANALYSIS_ERROR_CODES.contextTooLarge)
  }
  return output
}
