import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'
import type { AgentEvidenceRef, AgentFact, EvidenceSnapshot, SnapshotTrigger } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { prepareSnapshot } from '@platform/ai/analysis-run/run/snapshotPreparation'
import { MARKET_ANALYSIS_CONTEXT_FACT_BUDGET } from '@platform/ai/analysis-run/run/contextPolicy'
import { collectWebEvidence, webEvidenceQueryOf, withWebEvidence, type WebEvidenceLookup } from '@platform/ai/analysis-run/evidence/webEvidence'
import {
  MARKET_ANALYSIS_CONTEXT_CAVEATS,
  MARKET_ANALYSIS_CONTEXT_SCHEMA_VERSION,
  MARKET_ANALYSIS_CONTRACT_POLICY,
  MARKET_ANALYSIS_POLICY_PATH_SOURCE_ID,
  type AnalysisDomain,
  type EventGroup,
  type MarketAnalysisContextAvailable,
  type SourceHealthFlag
} from '@capabilities/briefing/browser'
import {
  mergeDomainObservation,
  observation,
  projectAnalysisContextFromReadPorts,
  safeProject,
  safeQuery
} from '@capabilities/shared-contracts'
import {
  applyMacroFactCap,
  applyReservedFacts,
  projectMacroMarket,
  projectMacroRates,
  projectPolicyPath
} from '@capabilities/macro-research'
import {
  appendAnalysisEventEvidence,
  appendAnalysisNewsSentiment,
  newsSentimentSince,
  type AnalysisNewsSentimentQuery,
  type EvidenceExcerptQuery
} from '@capabilities/intelligence'

import { readAnalysisCalendarMonth } from '../public-query/marketAnalysisCalendarReader'
import { marketCalendarObservationPolicy } from '../macro-calendar/marketCalendarObservationNormalization'
import type { MarketCalendarPage } from '../contracts/marketCalendarQueryContracts'
import type { MarketAnalysisDomainObservation } from '@capabilities/shared-contracts'
import { projectCalendarContext } from './calendarContextProjection'
import { setCalendarToolDeps } from '../tools/calendarToolHandlers'
import { setSearchReleaseValueToolDeps } from '../tools/searchReleaseValueToolHandler'
import {
  installEventWatchCalendarRuntime,
  type EventWatchCalendarLifecycle
} from '../application/eventWatchCalendarRuntime'
import {
  addSafeEvidenceRefs,
  attachQueryEvidence,
  isSourceHealthEnvelope,
  toSourceHealthFlag,
  utf8JsonBytes
} from './calendarSnapshotSupport'

/**
 * event-watch 日历档 `buildSnapshot`（§4.1.14 裁定 C）。
 *
 * 运行时实例由产品/平台装配在启动时经 `configureEventWatchRuntime(ports)` 注入一次；没配就抛
 * `analysis-read-runtime-unconfigured`，绝不静默返回空快照。快照按产品当前上下文同一口径组装：
 * 日历域自己投影；宏观其余三路经 macro-research 公开投影；市场状态/资金/情绪/持仓四域是反向依赖
 * （它们都 dependsOn event-watch，直接 import 会成环），由装配处经 `projectOtherDomains` 把各能力
 * 公开投影交进来。事件证据与新闻窗口走 intelligence 公开入口；来源健康与联网取证经端口注入。
 */
export type EventWatchReadPorts = Readonly<{
  /** 本能力日历：标准表月查询（原始页面）。 */
  queryMarketCalendarMonth: (input: unknown) => MarketCalendarPage
  /** 宏观非日历三路：取原始快照；投影走 macro-research 公开入口。 */
  queryMacroMarketSnapshot?: () => Parameters<typeof projectMacroMarket>[0]
  queryMacroRatesSnapshot?: () => Parameters<typeof projectMacroRates>[0]
  queryPolicyPath?: (input: Readonly<{ asOf: string }>) => Promise<Parameters<typeof projectPolicyPath>[0]>
  /**
   * 反向依赖四域（market-watch / derivatives / funds-ledger / sentiment）的公开投影由装配处注入：
   * 回调把非日历域的读数并入累加器（与产品 `buildMarketAnalysisContext` 的顺序一致）。
   */
  projectOtherDomains: (input: Readonly<{
    asOf: string
    facts: AgentFact<AnalysisDomain>[]
    evidenceRefs: Map<string, AgentEvidenceRef>
    caveats: Set<string>
    observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>
  }>) => Promise<void> | void
  /** 触发事件键集合（显著性闸门给的保留位），缺省为空。 */
  triggeredEventKeys?: readonly string[]
  /** 本能力/情报读口：事件组、证据摘录、新闻窗口、运行与修订。 */
  getEventGroup: (eventGroupId: string) => Pick<EventGroup, 'eventRefs' | 'groupType'> | undefined
  evidence?: EvidenceExcerptQuery
  queryNewsSentiment?: AnalysisNewsSentimentQuery
  listRevisions?: () => readonly Readonly<{ itemId: string; detectedAt: string }>[]
  listRuns?: () => readonly Pick<AnalysisRun, 'status' | 'startedAt' | 'queuedAt' | 'completedAt'>[]
  listSnapshots: (eventGroupId: string) => readonly Readonly<{ asOf: string }>[]
  getSourceHealth?: (input: Readonly<{ asOf: string }>) => Promise<unknown>
  webEvidence?: Readonly<{ lookup: WebEvidenceLookup; now: () => string; timeoutMs?: number }>
}>

export type EventWatchRuntimePorts = Readonly<{
  now: () => string
  idFactory: () => string
  schemaVersion: EvidenceSnapshot['schemaVersion']
  policyVersion: string
  reads: EventWatchReadPorts
}>

/** 平台统一 `CapabilityRuntimePorts` 的窄口（本能力实际用到的字段）。 */
export type EventWatchPlatformPorts = Readonly<{
  now: CapabilityRuntimePorts['now']
  newId: CapabilityRuntimePorts['newId']
  productId?: CapabilityRuntimePorts['productId']
  dataDir?: CapabilityRuntimePorts['dataDir']
  jobRuntime?: CapabilityRuntimePorts['jobRuntime']
  ipc?: Pick<CapabilityRuntimePorts['ipc'], 'register'>
  getAppLanguage?: CapabilityRuntimePorts['getAppLanguage']
  getTimeZone?: CapabilityRuntimePorts['getTimeZone']
  platformFetch?: CapabilityRuntimePorts['platformFetch']
  webSearch?: CapabilityRuntimePorts['webSearch']
  readPorts?: CapabilityRuntimePorts['readPorts']
  structuredModelInvocation?: CapabilityRuntimePorts['structuredModelInvocation']
  analysisRepository?: CapabilityRuntimePorts['analysisRepository']
  webEvidence?: CapabilityRuntimePorts['webEvidence']
  workLog?: CapabilityRuntimePorts['workLog']
  registerDisposer?: CapabilityRuntimePorts['registerDisposer']
  log?: CapabilityRuntimePorts['log']
}>

let configuredRuntime: EventWatchRuntimePorts | undefined
let configuredCalendarRuntime: EventWatchCalendarLifecycle | undefined

/**
 * 平台自动装配调用的入口：只收统一 `CapabilityRuntimePorts` 的窄口。
 *
 * 快照所需读口从 `ports.readPorts.get(...)` 取；跨域投影（反向依赖四域）目前不在统一端口内，
 * 缺时显式失败而不是返回空快照。
 */
export function configureEventWatchRuntime(
  ports: EventWatchPlatformPorts | undefined
): EventWatchCalendarLifecycle | undefined {
  if (ports === undefined) {
    configuredRuntime = undefined
    configuredCalendarRuntime?.dispose()
    configuredCalendarRuntime = undefined
    setCalendarToolDeps(undefined)
    setSearchReleaseValueToolDeps(undefined)
    return undefined
  }
  configuredRuntime = eventWatchRuntimeFromPlatformPorts(ports)
  configuredCalendarRuntime?.dispose()
  configuredCalendarRuntime = installEventWatchCalendarRuntime(ports)
  return configuredCalendarRuntime
}

export function eventWatchRuntimeConfigured(): boolean {
  return configuredRuntime !== undefined
}

type EventWatchIntelligenceReads = Readonly<{
  listRevisions?: NonNullable<EventWatchReadPorts['listRevisions']>
  getSourceHealth?: NonNullable<EventWatchReadPorts['getSourceHealth']>
  getEvidenceExcerpt?: (input: Parameters<NonNullable<EventWatchReadPorts['evidence']>['getEvidenceExcerpt']>[0]) =>
    ReturnType<NonNullable<EventWatchReadPorts['evidence']>['getEvidenceExcerpt']>
  queryNewsSentiment?: (input: Parameters<NonNullable<EventWatchReadPorts['queryNewsSentiment']>['query']>[0]) =>
    ReturnType<NonNullable<EventWatchReadPorts['queryNewsSentiment']>['query']>
}>

function eventWatchRuntimeFromPlatformPorts(ports: EventWatchPlatformPorts): EventWatchRuntimePorts {
  const readPorts = ports.readPorts
  const own = readPorts?.get<Readonly<{ queryMarketCalendarMonth?: (input: unknown) => MarketCalendarPage }>>('event-watch')
  const macro = readPorts?.get<Readonly<{
    queryMacroMarketSnapshot?: () => Parameters<typeof projectMacroMarket>[0]
    queryMacroRatesSnapshot?: () => Parameters<typeof projectMacroRates>[0]
    queryPolicyPath?: (input: Readonly<{ asOf: string }>) => Promise<Parameters<typeof projectPolicyPath>[0]>
  }>>('macro-research')
  const marketWatch = readPorts?.get<Readonly<{
    queryMacroMarketSnapshot?: () => Parameters<typeof projectMacroMarket>[0]
  }>>('market-watch')
  const intelligence = readPorts?.get<EventWatchIntelligenceReads>('intelligence')
  const repository = ports.analysisRepository
  const reads: EventWatchReadPorts = {
    queryMarketCalendarMonth: own?.queryMarketCalendarMonth ?? (() => ({
      state: 'unavailable', failureCode: 'query-unavailable'
    })),
    ...(macro?.queryMacroMarketSnapshot === undefined && marketWatch?.queryMacroMarketSnapshot === undefined
      ? {}
      : { queryMacroMarketSnapshot: macro?.queryMacroMarketSnapshot ?? marketWatch!.queryMacroMarketSnapshot! }),
    ...(macro?.queryMacroRatesSnapshot === undefined ? {} : { queryMacroRatesSnapshot: macro.queryMacroRatesSnapshot }),
    ...(macro?.queryPolicyPath === undefined ? {} : { queryPolicyPath: macro.queryPolicyPath }),
    // 反向依赖四域（market-watch/derivatives/funds-ledger/sentiment）各自的 readPorts 暴露
    // `projectAnalysisContext`；按公开契约逐个调用，不在本能力里 import 根入口。
    projectOtherDomains: (input) => projectAnalysisContextFromReadPorts(
      readPorts ?? { get: () => undefined },
      input
    ),
    getEventGroup: (eventGroupId) => {
      const group = repository?.getEventGroup(eventGroupId)
      return group === undefined ? undefined : {
        eventRefs: group.eventRefs,
        groupType: group.groupType as EventGroup['groupType']
      }
    },
    ...(intelligence?.getEvidenceExcerpt === undefined
      ? {}
      : { evidence: { getEvidenceExcerpt: (input) => intelligence.getEvidenceExcerpt!(input) } }),
    ...(intelligence?.queryNewsSentiment === undefined
      ? {}
      : { queryNewsSentiment: { query: (input) => intelligence.queryNewsSentiment!(input) } }),
    ...(intelligence?.listRevisions === undefined ? {} : { listRevisions: intelligence.listRevisions }),
    // 延迟代理：configure 期不探测 repository.listRuns，调用时再取。
    listRuns: () => repository?.listRuns?.() ?? [],
    listSnapshots: (eventGroupId) => (repository?.listSnapshots?.(eventGroupId) ?? []).map(snapshot => ({ asOf: snapshot.asOf })),
    ...(intelligence?.getSourceHealth === undefined ? {} : { getSourceHealth: (input) => intelligence.getSourceHealth!(input) }),
    ...(ports.webEvidence === undefined ? {} : { webEvidence: ports.webEvidence })
  }
  return {
    now: ports.now,
    idFactory: () => `mi-es-${ports.newId()}`,
    schemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.schemaVersion,
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
    reads
  }
}

const UNCONFIGURED_ERROR = 'analysis-read-runtime-unconfigured'
const MATRIX_DOMAIN_ORDER: readonly AnalysisDomain[] = Object.freeze(['macro', 'capital', 'sentiment', 'funding', 'cross-asset'])
const CONTEXT_FACT_DOMAIN_ORDER: readonly AnalysisDomain[] = Object.freeze(['macro', 'cross-asset', 'capital', 'sentiment', 'funding'])
const EVENT_GROUP_MISSING = 'analysis-event-group-not-found'

const dummyEvidenceQuery: EvidenceExcerptQuery = {
  getEvidenceExcerpt: async () => { throw new Error('evidence-query-unconfigured') }
}

export async function buildCalendarEventSnapshot(input: AnalysisRunContext): Promise<EvidenceSnapshot> {
  const runtime = configuredRuntime
  if (runtime === undefined) throw new Error(UNCONFIGURED_ERROR)
  const reads = runtime.reads
  const eventGroupId = input.run.eventGroupId
  const asOf = input.now

  const prepared = await prepareSnapshot<MarketAnalysisContextAvailable, SnapshotTrigger, { itemId: string; detectedAt: string }>({
    listSnapshots: groupId => reads.listSnapshots(groupId),
    readItems: () => [],
    buildContext: async ({ eventGroupId: groupId, asOf: contextAsOf }) => {
      const facts: AgentFact<AnalysisDomain>[] = []
      const evidenceRefs = new Map<string, AgentEvidenceRef>()
      const caveats = new Set<string>()
      const observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>> = {}

      const marketQuery = reads.queryMarketCalendarMonth
      const month = contextAsOf.slice(0, 7)
      const provider = readAnalysisCalendarMonth(marketQuery, { month, asOf: contextAsOf })
      safeProject(
        () => projectCalendarContext({ official: undefined, provider }, contextAsOf, facts, evidenceRefs, caveats, observations),
        observations, 'macro', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable
      )
      if (provider.observations.length === 0 && provider.caveats.includes(marketCalendarObservationPolicy.caveats.pageUnavailable)) {
        observations.macro = observation('unavailable', 'unavailable', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarUnavailable])
        caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarUnavailable)
      }

      const macroMarket = reads.queryMacroMarketSnapshot
      safeProject(
        () => projectMacroMarket(macroMarket ? macroMarket() : undefined, contextAsOf, facts, caveats, observations),
        observations, 'macro', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable
      )
      const macroRates = reads.queryMacroRatesSnapshot
      safeProject(
        () => projectMacroRates(macroRates ? macroRates() : undefined, contextAsOf, facts, caveats, observations),
        observations, 'macro', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable
      )
      if (reads.queryPolicyPath !== undefined) {
        const policyRead = await safeQuery(() => reads.queryPolicyPath!({ asOf: contextAsOf }))
        safeProject(
          () => projectPolicyPath(policyRead ?? { state: 'unavailable' }, contextAsOf, facts, caveats, observations),
          observations, 'macro', MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable
        )
      }

      await reads.projectOtherDomains({ asOf: contextAsOf, facts, evidenceRefs, caveats, observations })

      attachQueryEvidence(facts, evidenceRefs, contextAsOf)

      const sourceHealth: SourceHealthFlag[] = []
      const health = reads.getSourceHealth === undefined
        ? undefined
        : await safeQuery(() => reads.getSourceHealth!({ asOf: contextAsOf }))
      if (isSourceHealthEnvelope(health)) {
        addSafeEvidenceRefs(health.evidenceRefs, evidenceRefs)
        for (const source of health.data.sources) sourceHealth.push(toSourceHealthFlag(source, contextAsOf))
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
        new Set(reads.triggeredEventKeys ?? []),
        MARKET_ANALYSIS_CONTRACT_POLICY.maximumCollectionItems,
        undefined,
        MARKET_ANALYSIS_CONTEXT_FACT_BUDGET.minimumFactsPerDomain
      )
      if (keptFacts.length < macroCapped.facts.length) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.maxItemsTruncated)
      const policyAvailable = macroCapped.facts.filter(entry => entry.sourceId === MARKET_ANALYSIS_POLICY_PATH_SOURCE_ID).length
      const policyKept = keptFacts.filter(entry => entry.sourceId === MARKET_ANALYSIS_POLICY_PATH_SOURCE_ID).length
      if (policyAvailable > 0 && policyKept < policyAvailable) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.policyPathTruncated)

      const context: MarketAnalysisContextAvailable = {
        state: 'available',
        schemaVersion: MARKET_ANALYSIS_CONTEXT_SCHEMA_VERSION,
        profileId: MARKET_ANALYSIS_CONTRACT_POLICY.dataAccessProfileId,
        eventGroupId: groupId,
        asOf: contextAsOf,
        dataCutoff: contextAsOf,
        snapshotId: null,
        snapshotHash: null,
        facts: keptFacts,
        missingDomains,
        caveats: [...caveats],
        evidenceRefs: [...evidenceRefs.values()],
        sourceHealth,
        domainAccess: []
      }
      return utf8JsonBytes(context) > MARKET_ANALYSIS_CONTRACT_POLICY.maximumModelOutputBytes
        ? { state: 'unavailable', errorCode: 'analysis-context-too-large' }
        : context
    },
    validateContext: context => reads.getEventGroup(context.eventGroupId) === undefined
      ? { state: 'unavailable', errorCode: EVENT_GROUP_MISSING }
      : undefined,
    enrichEventEvidence: async (context) => {
      const group = reads.getEventGroup(context.eventGroupId)
      return group === undefined || group.eventRefs.length === 0 || reads.evidence === undefined
        ? context
        : appendAnalysisEventEvidence(context, group, reads.evidence, reads.listRevisions ?? (() => []))
    },
    enrichNewsSentiment: async (context, { previousAsOf, asOf: contextAsOf }) => {
      const since = newsSentimentSince(reads.listRuns?.() ?? [], previousAsOf)
      return appendAnalysisNewsSentiment(
        context,
        reads.evidence ?? dummyEvidenceQuery,
        reads.queryNewsSentiment,
        { timeZone: input.timeZone, asOf: contextAsOf, ...(since === undefined ? {} : { since }) },
        reads.listRevisions
      )
    },
    enrichTriggeredNews: async context => ({ context }),
    enrichWebEvidence: async (context) => {
      const web = reads.webEvidence
      if (web === undefined) return context
      const outcome = await collectWebEvidence({
        query: webEvidenceQueryOf(context.facts as readonly { metric: string; value: unknown; subject?: string }[]),
        lookup: web.lookup,
        asOf: context.asOf,
        now: web.now,
        ...(web.timeoutMs === undefined ? {} : { timeoutMs: web.timeoutMs })
      })
      return withWebEvidence(context, outcome)
    }
  }, { eventGroupId, asOf })
  if ('state' in prepared) throw new Error(prepared.errorCode)

  const context = prepared.context
  const facts = [...context.facts].sort((left, right) =>
    left.domain.localeCompare(right.domain) || left.factId.localeCompare(right.factId))
  const missingDomains = [...context.missingDomains].sort()
  const caveats = [...context.caveats].sort()
  const evidenceRefs = [...context.evidenceRefs].sort((left, right) =>
    left.evidenceRefId.localeCompare(right.evidenceRefId))
  const snapshotHash = buildAnalysisSnapshotHash({
    profileId: context.profileId,
    asOf: context.asOf,
    dataCutoff: context.dataCutoff,
    facts,
    missingDomains,
    caveats,
    evidenceRefs
  })
  return Object.freeze({
    id: runtime.idFactory(),
    schemaVersion: runtime.schemaVersion,
    eventGroupId,
    asOf: context.asOf,
    dataCutoff: context.dataCutoff,
    snapshotHash,
    profileId: context.profileId,
    facts,
    missingDomains,
    caveats,
    evidenceRefs,
    sourceHealth: context.sourceHealth.map(item => ({ ...item })),
    createdAt: runtime.now(),
    policyVersion: runtime.policyVersion
  })
}
