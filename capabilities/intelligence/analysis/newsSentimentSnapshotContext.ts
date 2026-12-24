import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'
import type { AgentEvidenceRef, AgentFact, EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import {
  MARKET_ANALYSIS_CONTRACT_POLICY,
  MARKET_ANALYSIS_CONTEXT_CAVEATS,
  MARKET_ANALYSIS_CONTEXT_SCHEMA_VERSION,
  MARKET_ANALYSIS_ERROR_CODES,
  type EventGroup,
  type MarketAnalysisContextAvailable,
  type SourceHealthFlag
} from '@capabilities/briefing/browser'
import type { AnalysisDomain, MarketAnalysisDomainObservation } from '@capabilities/shared-contracts'
import { fact, observation, safeProject, safeQuery } from '@capabilities/shared-contracts'
import { MARKET_ANALYSIS_CONTEXT_FACT_BUDGET } from '@platform/ai/analysis-run/run/contextPolicy'
import { crossAssetAnalysisRanges, crossAssetCaveatsOf, readCrossAssetSnapshots, projectCrossAsset } from '@capabilities/market-watch'
import type { CrossAssetRange, CrossAssetSnapshot, MarketDivergenceResult } from '@capabilities/market-watch/browser'
import { projectFundingDomain, type FundingDomainQueryService } from '@capabilities/derivatives'
import type { CapitalConditionsSnapshotResult } from '@capabilities/funds-ledger'
import { projectSentiment, readSentimentLegs, type SentimentLegService } from '@capabilities/sentiment'
import {
  readAnalysisCalendarMonth,
  type MarketCalendarPage
} from '@capabilities/event-watch'
import type { MacroReleaseQuery, MacroReleaseReadResult } from '@capabilities/event-watch/browser'
import type { MarketIntelligenceQueryResult, SourceHealthData } from '../browser'
import type { AgentSafeEvidenceRef } from '../browser'
import type { IntelligenceItem } from '../schema/intelligenceItem'
import type { NewsSentimentRecord } from '../schema/newsSentiment'
import type { NewsWorkLogJudgement } from '../contracts/newsWorkLogContent'
import type { AnalysisNewsSentimentQuery } from './analysisNewsSentimentEvidence'
import type { EvidenceExcerptQuery } from './analysisEventEvidence'
import type { PersistedNewsItemReader } from '../store/persistedNewsItemReader'
import { projectNewsSnapshotCalendar } from './newsSentimentSnapshotCalendar'
import {
  attachQueryEvidence,
  projectCapital,
  pushDivergenceFacts,
  type NewsSnapshotObservations
} from './newsSentimentSnapshotProjections'
import {
  addSafeEvidenceRefs,
  applyMacroFactCap,
  applyReservedFacts,
  isEnvelope,
  isSourceHealthData,
  toSourceHealthFlag,
  utf8JsonBytes
} from './newsSentimentSnapshotSupport'

/**
 * 新闻快照读口（§4.1.14 裁定 C）：能力在 `buildSnapshot` 里用本包 + 已声明 dependsOn
 * 能力（market-watch / derivatives / funds-ledger / sentiment / event-watch）的公开入口取数；
 * 数据库/查询服务由产品装配在启动时经 `configureIntelligenceRuntime(ports)` 注入一次。
 *
 * `macroDomain` 是唯一一个从装配注入的域读口：macro-research 已 dependsOn intelligence，
 * intelligence 反向声明会成环（G7），所以宏观非日历三路（市场/利率/政策路径）由装配经
 * macro-research 公开投影实现后注入；其余跨能力投影全部走 dependsOn 公开入口。
 */

export type IntelligenceNewsReadPorts = Readonly<{
  /** 本能力：新闻条目与修订。 */
  listItems: () => readonly IntelligenceItem[]
  readItem?: PersistedNewsItemReader
  listRevisions: () => readonly Readonly<{ itemId: string; detectedAt: string }>[]
  /** 本能力：判定读口（触发项判定与窗口判定共用）。 */
  latestNewsSentiment: (itemId: string, asOf: string) => NewsSentimentRecord | undefined
  queryNewsSentiment?: AnalysisNewsSentimentQuery
  /** 本能力：证据摘录读口（事件证据、窗口舆情与触发项共用）。 */
  evidence: EvidenceExcerptQuery
  /** 本能力：运行/事件组/快照读口。 */
  repository: Readonly<{
    getEventGroup: (eventGroupId: string) => Pick<EventGroup, 'eventRefs' | 'groupType'> | undefined
    listRuns: () => readonly Pick<AnalysisRun, 'status' | 'startedAt' | 'queuedAt' | 'completedAt'>[]
    listSnapshots: (eventGroupId: string) => readonly Readonly<{ asOf: string }>[]
    /** 这次运行被哪条新闻触发；未给时按账本锚点解析（信号触发路径）。 */
    triggeredItemIdOf?: (run: AnalysisRun) => string | undefined
    triggerOf?: (runId: string) => Readonly<{ changeHash: string; reasonCode: string }> | undefined
    latestNewsSentimentByStoryKey?: (storyKey: string, asOf: string) => Readonly<{ itemId: string }> | undefined
  }>
  /** dependsOn 能力公开入口需要的查询服务。 */
  queryCrossAssetSnapshot: (
    input: Readonly<{ range: CrossAssetRange; asOf: string; knowledgeAt: string }>
  ) => Promise<CrossAssetSnapshot | undefined>
  getCrossAssetQueryFailure?: () => string | null
  funding: FundingDomainQueryService
  queryCapitalConditionsSnapshot: (
    input: Readonly<{ asOf: string }>
  ) => Promise<CapitalConditionsSnapshotResult>
  queryMarketDivergence?: (input: Readonly<{ asOf: string }>) => Promise<MarketDivergenceResult>
  sentiment: SentimentLegService
  queryMarketCalendarMonth?: (input: unknown) => MarketCalendarPage
  /** 丑牛发布级读口 `queryMacroReleases`（跨源同题候选，2026-12-24 晚定）：只走公开读口，不读内部表。 */
  queryMacroReleases?: (input: MacroReleaseQuery) => Promise<MacroReleaseReadResult>
  getSourceHealth?: (
    input: Readonly<{ asOf: string }>
  ) => Promise<MarketIntelligenceQueryResult<SourceHealthData>>
  /** 宏观非日历三路（市场/利率/政策路径）：macro-research 成环，由装配注入。 */
  macroDomain?: (input: Readonly<{
    asOf: string
    facts: AgentFact<AnalysisDomain>[]
    caveats: Set<string>
    observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>
  }>) => Promise<void> | void
  /** 诊断行（跨资产失败原因等）；缺省不打印。 */
  logDiagnostic?: (line: string) => void
  /**
   * 殿行（`buildWorkRecord` / 运行内容）的对象与摘要判定读口：产品装配用
   * `createWorkLogNewsJudgement` 接到评分库；缺省时 `buildWorkRecord` 返回 `undefined`
   * （拿不到就不写，不造字），不影响快照与运行本身。
   */
  newsJudgementOf?: (itemId: string) => NewsWorkLogJudgement | undefined
}>

export type NewsSentimentSnapshotWebEvidence = Readonly<{
  lookup: import('@platform/ai/analysis-run/evidence/webEvidence').WebEvidenceLookup
  now: () => string
  timeoutMs?: number
}>

export type IntelligenceRuntimeReads = IntelligenceNewsReadPorts & Readonly<{
  webEvidence?: NewsSentimentSnapshotWebEvidence
}>

/** 解析后的内部运行时形状：由 `configuredIntelligenceRuntime()` 从统一端口与过渡服务端口合成。 */
export type IntelligenceResolvedRuntime = Readonly<{
  /**
   * 产品身份：平台按 `product.manifest.id` 经 `configureIntelligenceRuntime(ports)` 注入（§4.1.19 ②）。
   * 能力包不写死产品 id；舆情的任务 id 前缀与到达通知身份由它派生。未注入时回落到包内既有常量。
   */
  productId?: string
  now: () => string
  idFactory: () => string
  schemaVersion: EvidenceSnapshot['schemaVersion']
  policyVersion: string
  reads: IntelligenceRuntimeReads
}>

const MATRIX_DOMAIN_ORDER: readonly AnalysisDomain[] = Object.freeze(['macro', 'capital', 'sentiment', 'funding', 'cross-asset'])
const CONTEXT_FACT_DOMAIN_ORDER: readonly AnalysisDomain[] = Object.freeze(['macro', 'cross-asset', 'capital', 'sentiment', 'funding'])

/** 组装新闻分析的五域上下文（产品 `buildMarketAnalysisContext` 的同一组投影与顺序）。 */
export async function buildNewsAnalysisContext(
  reads: IntelligenceRuntimeReads,
  input: Readonly<{ eventGroupId: string; asOf: string }>
): Promise<MarketAnalysisContextAvailable> {
  const asOf = input.asOf
  const facts: AgentFact<AnalysisDomain>[] = []
  const evidenceRefs = new Map<string, AgentEvidenceRef>()
  const caveats = new Set<string>()
  const observations: NewsSnapshotObservations = {}
  const log = reads.logDiagnostic ?? (() => undefined)

  // 宏观：日历事实（event-watch 公开读口）+ 装配注入的非日历三路（macro-research 投影）。
  const marketQuery = reads.queryMarketCalendarMonth
  if (marketQuery === undefined) {
    observations.macro = observation('missing', 'missing', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarQueryNotWired])
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarQueryNotWired)
  } else {
    const provider = readAnalysisCalendarMonth(marketQuery, { month: asOf.slice(0, 7), asOf })
    safeProject(() => projectNewsSnapshotCalendar(provider, asOf, facts, evidenceRefs, caveats, observations),
      observations, 'macro', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable)
  }
  if (reads.macroDomain !== undefined) {
    await reads.macroDomain({ asOf, facts, caveats, observations })
  }

  // 背离只读一次，资金与情绪两处共用。
  const divergence = reads.queryMarketDivergence === undefined
    ? undefined
    : await safeQuery(() => reads.queryMarketDivergence!({ asOf }))

  // 资金面：本能力公开的 ETF 窗口计算；稳定币与 ETF 事实与产品同口径。
  const capital = await safeQuery(() => reads.queryCapitalConditionsSnapshot({ asOf }))
  safeProject(() => projectCapital(capital, divergence, asOf, facts, caveats, observations),
    observations, 'capital', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable)

  // 情绪：sentiment 公开入口投影恐贪 + 期权偏斜。
  const legs = await readSentimentLegs(reads.sentiment, asOf, safeQuery)
  safeProject(() => projectSentiment(legs.index, legs.indexSeries, legs.skew, asOf, facts, caveats, observations, {
    fact: (domain, subject, metric, value, unit, sourceId, observedAt, snapshotAsOf, comparability, identitySuffix, options) =>
      fact(domain, subject, metric, value, unit, sourceId, observedAt, snapshotAsOf, comparability, identitySuffix, options),
    pushDivergenceFacts: () => pushDivergenceFacts('sentiment', divergence, asOf, facts, ['narrative-price']),
    observation: (queryState, freshness, factCount, evidenceCount, observationCaveats) => ({
      queryState, freshness, factCount, evidenceCount, caveats: observationCaveats
    }),
    caveats: MARKET_ANALYSIS_CONTEXT_CAVEATS
  }), observations, 'sentiment', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable)

  // 合约持仓与费率：derivatives 公开入口。
  await projectFundingDomain({ queryService: reads.funding, asOf, facts, caveats, observations })

  // 跨资产：market-watch 公开入口。
  const read = await readCrossAssetSnapshots({
    ranges: crossAssetAnalysisRanges,
    asOf,
    query: range => reads.queryCrossAssetSnapshot({ range, asOf, knowledgeAt: asOf })
  })
  const snapshots = read.snapshots
  safeProject(() => projectCrossAsset(snapshots, asOf, facts, caveats, observations),
    observations, 'cross-asset', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable)
  crossAssetCaveatsOf({
    caveats,
    snapshots: [...snapshots.values()],
    asOf,
    failure: reads.getCrossAssetQueryFailure?.() ?? read.failure,
    log
  })

  attachQueryEvidence(facts, evidenceRefs, asOf)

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
    const state = observations[domain]
    if (state === undefined) continue
    for (const caveat of state.caveats) {
      if (caveat !== 'query-not-run' && caveat !== 'domain-not-requested') caveats.add(caveat)
    }
  }

  const sortedFacts = [...facts].sort((left, right) =>
    CONTEXT_FACT_DOMAIN_ORDER.indexOf(left.domain) - CONTEXT_FACT_DOMAIN_ORDER.indexOf(right.domain)
    || (right.observedAt ?? '').localeCompare(left.observedAt ?? '')
    || left.factId.localeCompare(right.factId))
  const macroCapped = applyMacroFactCap(sortedFacts, MARKET_ANALYSIS_CONTEXT_FACT_BUDGET.maximumMacroFacts)
  if (macroCapped.truncated) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.maxItemsTruncated)
  const keptFacts = applyReservedFacts(
    macroCapped.facts,
    MARKET_ANALYSIS_CONTRACT_POLICY.maximumCollectionItems,
    MARKET_ANALYSIS_CONTEXT_FACT_BUDGET.minimumFactsPerDomain
  )
  if (keptFacts.length < macroCapped.facts.length) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.maxItemsTruncated)

  const output: MarketAnalysisContextAvailable = {
    state: 'available',
    schemaVersion: MARKET_ANALYSIS_CONTEXT_SCHEMA_VERSION,
    profileId: MARKET_ANALYSIS_CONTRACT_POLICY.dataAccessProfileId,
    eventGroupId: input.eventGroupId,
    asOf,
    dataCutoff: asOf,
    snapshotId: null,
    snapshotHash: null,
    facts: keptFacts,
    missingDomains,
    caveats: [...caveats],
    evidenceRefs: [...evidenceRefs.values()],
    sourceHealth,
    domainAccess: []
  }
  if (utf8JsonBytes(output) > MARKET_ANALYSIS_CONTRACT_POLICY.maximumModelOutputBytes) {
    throw new Error(MARKET_ANALYSIS_ERROR_CODES.contextTooLarge)
  }
  return output
}
