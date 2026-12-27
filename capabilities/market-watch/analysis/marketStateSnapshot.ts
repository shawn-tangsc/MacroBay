import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import type { AgentEvidenceRef, EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { prepareSnapshot } from '@platform/ai/analysis-run/run/snapshotPreparation'
import { fact, mergeDomainObservation, observation, type AnalysisDomain, type MarketAnalysisDomainObservation } from '@capabilities/shared-contracts'
import {
  MARKET_ANALYSIS_CONTRACT_POLICY,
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
import type { DashboardFeedStatusQuery } from '../macro-market/dashboardFeedStatusQuery'
import { crossAssetAnalysisRanges } from '../cross-asset/crossAssetAnalysisWindows'
import { readCrossAssetSnapshots } from '../public-query/crossAssetDiagnostics'
import { crossAssetCaveatsOf } from '../public-query/crossAssetDomainCaveats'
import { projectCrossAsset } from '../public-query/crossAssetFactProjection'
import { pushDivergenceFacts } from '../public-query/divergenceFactProjection'
import { projectMacroMarket } from './marketStateMacroMarketProjection'
import { registerMarketWatchIpcHandlers, resetMarketWatchIpcRegistration } from '../ipc/marketWatchIpcRuntime'
import { MARKET_WATCH_PRODUCT_ID } from '../macro-market/marketWatchIdentity'
import { configureMarketWatchReadPortLookup } from '../public-query/marketWatchReadRuntime'
import { configureMarketWatchRetentionStores } from '../public-query/marketWatchRetentionPorts'
import { configureMarketWatchRuntimeAccess, marketWatchCrossAssetOps } from '../public-query/marketWatchRuntimeAccess'
import { queryMarketDivergenceFromReadPorts } from '../public-query/divergenceReadPortQuery'
import { readCrossAssetFailure } from '../public-query/crossAssetFailureReason'
import type { DataSourcesReadPorts } from '@capabilities/data-sources'
import { setMarketDivergenceToolReader } from '../tools/marketDivergenceTool'
import { setCrossAssetSnapshotToolPort } from '../tools/crossAssetSnapshotTool'
import { setConfigureCrossAssetWriteToolDeps } from '../tools/marketWatchToolHandlers'
import { setDashboardFeedStatusToolReader } from '../tools/dashboardFeedStatusTool'
import { setMacroMarketSnapshotToolReader } from '../tools/macroMarketSnapshotTool'
import { createPriceCandlesAccess } from '../market-candles/priceCandlesAccess'
import { setPriceCandlesToolAccess } from '../tools/priceCandlesTool'
import type { UsEquityTradingDayClosures } from '@capabilities/event-watch/browser'
import { registerMarketCandlesRetentionJob } from '../market-candles/marketCandlesRetentionJob'
import { createUsEquityPriceLeg } from '../market-candles/usEquityPriceReading'
import { createCryptoSpotPriceLeg } from '../market-candles/cryptoSpotPriceReading'
import { configureCryptoSpotSeriesReadsFromProfiles } from '../public-query/priceBasisReads'
import { configureInstrumentPriceReads } from '../public-query/instrumentPriceReads'
import { createMarketKlineRuntime, type MarketKlineRuntime } from '../kline/klineRuntime'
import { wireCrossAssetFromRuntimePorts, type CrossAssetCapabilityPorts } from '../cross-asset/crossAssetWiring'
import { configureMarketWatchSignalProducers } from '../signals/marketWatchSignalProducers'
import { registerTraceabilityOwners } from './traceabilityOwners'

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
  queryMacroMarketSnapshot: (input?: { dollarSourceId?: string }) => MacroMarketSnapshot | undefined
  queryMarketCalendarMonth: (input: unknown) => MarketCalendarPage
  queryMarketDivergence?: (input: Readonly<{ asOf: string }>) => Promise<MarketDivergenceResult>
  /** 看板来源状态的读口实例（`createDashboardFeedStatusQuery`）；缺席＝未接，不猜健康。 */
  dashboardFeedStatus?: Pick<DashboardFeedStatusQuery, 'status'>
}>

const MARKET_WATCH_ANALYSIS_POLICY_VERSION = 'cryptoMarketAnalysisTriggerPolicy.v1'

/** 从统一端口里取 event-watch 的日历读口（§4.1.20.2：跨能力只走 readPorts）。 */
export type EventWatchCalendarReadPort = Readonly<{
  queryMarketCalendarMonth: (input: unknown) => MarketCalendarPage
}>

/** 平台统一 `CapabilityRuntimePorts` 的窄口（本能力实际用到的字段）。 */
export type MarketStatePlatformPorts = CrossAssetCapabilityPorts

type MarketStateRuntime = Readonly<{
  now: () => string
  idFactory: () => string
  schemaVersion: EvidenceSnapshot['schemaVersion']
  policyVersion: string
  reads: MarketStateReadPorts
}>

let configuredPlatformRuntime: MarketStateRuntime | undefined
let configuredDispose: (() => void) | undefined
let configuredUnregisterDisposer: (() => void) | undefined
let configuredKlineRuntime: MarketKlineRuntime | undefined

function calendarReadOf(ports: MarketStatePlatformPorts): MarketStateReadPorts['queryMarketCalendarMonth'] {
  const eventWatch = ports.readPorts?.get<EventWatchCalendarReadPort>('event-watch')
  if (typeof eventWatch?.queryMarketCalendarMonth === 'function') {
    return input => eventWatch.queryMarketCalendarMonth(input)
  }
  return () => ({ state: 'unavailable', failureCode: 'query-unavailable' } as MarketCalendarPage)
}

/**
 * 平台自动装配按统一 `CapabilityRuntimePorts` 的窄口调用（§4.1.20.6）。
 *
 * 读别的能力只走 `ports.readPorts.get(...)`；平台字段走 `ports.*`。跨资产 / 宏观市场 / 背离
 * 读口均在这里从统一端口自建的 store 与运行期得到；未配置时公开读口按各自 failure-code fail-closed。
 */
export function configureMarketWatchRuntime(ports: MarketStatePlatformPorts | undefined): void {
  configuredDispose?.()
  configuredDispose = undefined
  configuredUnregisterDisposer?.()
  configuredUnregisterDisposer = undefined
  if (ports === undefined) {
    configuredKlineRuntime?.dispose()
    configuredKlineRuntime = undefined
    configuredPlatformRuntime = undefined
    configureMarketWatchReadPortLookup(undefined)
    configureMarketWatchRetentionStores(undefined)
    configureMarketWatchRuntimeAccess(undefined)
    configureMarketWatchSignalProducers(undefined)
    setMarketDivergenceToolReader(undefined)
    setCrossAssetSnapshotToolPort(undefined)
    setDashboardFeedStatusToolReader(undefined)
    setMacroMarketSnapshotToolReader(undefined)
    setPriceCandlesToolAccess(undefined)
    configureInstrumentPriceReads(undefined)
    configureCryptoSpotSeriesReadsFromProfiles({ profileStore: undefined })
    setConfigureCrossAssetWriteToolDeps(undefined)
    resetMarketWatchIpcRegistration()
    return
  }
  const newId = ports.newId
  const dataSources = ports.readPorts.get<Partial<DataSourcesReadPorts>>('data-sources')
  configuredKlineRuntime?.dispose()
  configuredKlineRuntime = createMarketKlineRuntime({
    dataDir: () => ports.dataDir,
    ...(dataSources?.crossAssetProfiles === undefined
      ? {}
      : { resolveProfile: sourceId => dataSources.crossAssetProfiles!.resolveProfile(sourceId) }),
    fetch: ports.platformFetch,
    ...(dataSources?.requestGovernanceQueue === undefined
      ? {}
      : { governanceQueue: dataSources.requestGovernanceQueue as never }),
    now: () => {
      const parsed = Date.parse(ports.now())
      return Number.isFinite(parsed) ? parsed : Date.now()
    },
    ...(ports.log === undefined ? {} : { log: ports.log })
  })
  configuredKlineRuntime.registerJobs(ports.jobRuntime)
  // 口径溯源的 owner 属本能力；平台机制只拿 ref id，策略值与函数引用在装配期从这里注入。
  registerTraceabilityOwners()
  registerMarketCandlesRetentionJob(ports.jobRuntime, { dataDir: () => ports.dataDir })
  // 先登记 IPC（配置了统一 ipc 时），wireCrossAsset 之后不会再重复注册 cross-asset 8 条。
  registerMarketWatchIpcHandlers({
    register: ports.ipc.register,
    productId: ports.productId ?? MARKET_WATCH_PRODUCT_ID,
    reads: () => configuredMarketWatchReads(),
    readPorts: ports.readPorts,
    kline: {
      query: payload => configuredKlineRuntime!.query(payload),
      handleDrawings: payload => configuredKlineRuntime!.handleDrawings(payload)
    }
  })
  let wired: ReturnType<typeof wireCrossAssetFromRuntimePorts>
  try {
    wired = wireCrossAssetFromRuntimePorts(ports)
  } catch (error) {
    resetMarketWatchIpcRegistration()
    throw error
  }
  configuredDispose = wired.dispose
  configuredUnregisterDisposer = ports.registerDisposer?.(async () => { wired.dispose() })
  configureMarketWatchRuntimeAccess({
    productId: ports.productId, dataDir: ports.dataDir,
    ...(wired.crossAssetRuntime === undefined ? {} : { runtime: wired.crossAssetRuntime }),
    configuration: wired.crossAssetConfiguration,
    ...(wired.crossAssetStore === undefined ? {} : { store: wired.crossAssetStore }),
    macroMarket: {
      store: wired.macroMarketStore,
      runtime: wired.macroMarketRuntime,
      live: wired.macroMarketLive
    }
  })
  // 跨资产写工具的审计库由平台统一端口按 dataDir 打开；动作端口用本能力自建的那一份。
  setConfigureCrossAssetWriteToolDeps(ports.openAgentChangeLog === undefined ? undefined : {
    crossAssetOps: marketWatchCrossAssetOps(),
    openChangeLog: () => ports.openAgentChangeLog!({ tableName: 'intelligence_agent_change_log' })
  })
  const readPorts = ports.readPorts
  configuredPlatformRuntime = {
    now: ports.now,
    idFactory: newId === undefined
      ? () => `mi-es-${globalThis.crypto.randomUUID()}`
      : () => `mi-es-${newId()}`,
    schemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.schemaVersion,
    policyVersion: MARKET_WATCH_ANALYSIS_POLICY_VERSION,
    reads: {
      queryCrossAssetSnapshot: wired.queryCrossAssetSnapshot,
      getCrossAssetQueryFailure: wired.getCrossAssetQueryFailure,
      queryMacroMarketSnapshot: input => wired.macroMarketSnapshot.snapshot(input),
      queryMarketCalendarMonth: calendarReadOf(ports),
      queryMarketDivergence: input => queryMarketDivergenceFromReadPorts(readPorts, input),
      dashboardFeedStatus: wired.dashboardFeedStatus
    }
  }
  configureMarketWatchReadPortLookup(readPorts)
  configureMarketWatchSignalProducers(wired.signalProducers)
  setMarketDivergenceToolReader(input => queryMarketDivergenceFromReadPorts(readPorts, input as Readonly<{ asOf: string }>))
  setDashboardFeedStatusToolReader(() => wired.dashboardFeedStatus.status())
  setMacroMarketSnapshotToolReader(() => wired.macroMarketSnapshot.snapshot())
  setCrossAssetSnapshotToolPort({
    queryCrossAssetSnapshot: input => wired.queryCrossAssetSnapshot(input),
    readConfiguration: async () => {
      const configuration = await marketWatchCrossAssetOps().readConfiguration()
      return configuration.state === 'unknown'
        ? { state: 'unknown' as const, enabled: null }
        : configuration
    },
    readLeaseState: () => marketWatchCrossAssetOps().readLeaseState(),
    readFailure: () => readCrossAssetFailure()
  })
  const cryptoSpotLeg = dataSources?.crossAssetProfiles === undefined
    ? undefined
    : createCryptoSpotPriceLeg({
      profileStore: dataSources.crossAssetProfiles,
      fetch: ports.platformFetch
    })
  let usEquityLeg: ReturnType<typeof createUsEquityPriceLeg> | undefined
  if (dataSources?.crossAssetProfiles === undefined || dataSources.sourceCredentials === undefined) {
    setPriceCandlesToolAccess(undefined)
  } else {
    const crossAssetProfiles = dataSources.crossAssetProfiles
    const sourceCredentials = dataSources.sourceCredentials
    const eventWatch = ports.readPorts.get<{
      readUsEquityTradingDayClosures?: (years: readonly number[]) => UsEquityTradingDayClosures | undefined
    }>('event-watch')
    const access = createPriceCandlesAccess({
      dataDir: () => ports.dataDir,
      profileStore: crossAssetProfiles,
      credentialStore: { getByRef: async credentialRef => (await sourceCredentials.getByRef(credentialRef)) ?? null },
      ...(eventWatch?.readUsEquityTradingDayClosures === undefined
        ? {}
        : { readTradingDayClosures: eventWatch.readUsEquityTradingDayClosures })
    })
    setPriceCandlesToolAccess(access)
    usEquityLeg = createUsEquityPriceLeg(access)
  }
  configureInstrumentPriceReads({
    ...(usEquityLeg === undefined ? {} : { usEquity: usEquityLeg }),
    ...(cryptoSpotLeg === undefined ? {} : { cryptoSpot: cryptoSpotLeg })
  })
  configureCryptoSpotSeriesReadsFromProfiles({
    profileStore: dataSources?.crossAssetProfiles,
    fetch: ports.platformFetch
  })
}

export function marketWatchRuntimeConfigured(): boolean {
  return configuredPlatformRuntime !== undefined
}

/** 包内读口（`public-query/marketWatchReadPorts.ts`）取同一次注入的读口实例；不经公开入口导出。 */
export function configuredMarketWatchReads(): MarketStateReadPorts | undefined {
  return configuredPlatformRuntime?.reads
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

function sortFacts(facts: readonly AgentFact[]): readonly AgentFact[] {
  return [...facts].sort((left, right) =>
    CONTEXT_FACT_DOMAIN_ORDER.indexOf(left.domain) - CONTEXT_FACT_DOMAIN_ORDER.indexOf(right.domain)
    || (right.observedAt ?? '').localeCompare(left.observedAt ?? '')
    || left.factId.localeCompare(right.factId))
}

export async function buildMarketStateSnapshot(input: AnalysisRunContext): Promise<EvidenceSnapshot> {
  const runtime = configuredPlatformRuntime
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
