import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import type { EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import type { EventGroup, MarketAnalysisContextAvailable, SnapshotTrigger } from '@capabilities/briefing/browser'
import { MARKET_ANALYSIS_CONTRACT_POLICY } from '@capabilities/shared-contracts'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { prepareSnapshot } from '@platform/ai/analysis-run/run/snapshotPreparation'
import { collectWebEvidence, webEvidenceQueryOf, withWebEvidence } from '@platform/ai/analysis-run/evidence/webEvidence'
import {
  appendAnalysisEventEvidence,
  appendAnalysisNewsSentiment,
  newsSentimentSince,
  triggeredNewsForFreeze,
  type IntelligenceItem
} from '@capabilities/intelligence'
import { buildMacroAnalysisContext } from './macroSnapshotContext'
import { configureMacroResearchIpc } from '../ipc/configureMacroResearchIpc'
import type { ManualMacroReads } from '../jobs/manualMacroRead'
import type { MacroResearchReadPorts, MacroResearchRuntimePorts } from './macroSnapshotPorts'
import { installMacroResearchRuntime, type MacroResearchRuntimeLifecycle } from './macroResearchRuntime'
import { buildEventTradeSnapshotAddition } from './eventTradeSnapshot'
import { eventTradeProfileOfTriggerKey } from './eventTradeProfiles'

export type { MacroResearchReadPorts, MacroResearchRuntimePorts } from './macroSnapshotPorts'

/**
 * macro-research `buildSnapshot`（§4.1.14 裁定 C）：经本能力 + dependsOn 公开入口组装证据快照。
 *
 * 运行时实例由产品/平台装配在启动时经 `configureMacroResearchRuntime(ports)` 注入一次；
 * 没配就抛 `analysis-read-runtime-unconfigured`，绝不静默返回空快照。流程照产品
 * `prepareMarketAnalysisSnapshot`：建五域上下文 → 事件证据 → 窗口舆情 → 触发项（宏观 run
 * 不带条目触发）→ 可选联网取证 → 平台 `prepareSnapshot` 算哈希；最后按产品冻结口径
 * 排序事实/引用/缺口并重算 `snapshotHash`（触发指针不进哈希）。
 */

const UNCONFIGURED_ERROR = 'analysis-read-runtime-unconfigured'

let configuredRuntime: MacroResearchRuntimePorts | undefined
let configuredMacroResearchLifecycle: MacroResearchRuntimeLifecycle | undefined

/** 平台统一 `CapabilityRuntimePorts` 的窄口（本能力实际用到的字段）。 */
export type MacroResearchPlatformPorts = Readonly<{
  now: CapabilityRuntimePorts['now']
  newId: CapabilityRuntimePorts['newId']
  productId?: CapabilityRuntimePorts['productId']
  dataDir?: CapabilityRuntimePorts['dataDir']
  ipc?: Pick<CapabilityRuntimePorts['ipc'], 'register'>
  readPorts?: CapabilityRuntimePorts['readPorts']
  jobRuntime?: CapabilityRuntimePorts['jobRuntime']
  platformFetch?: CapabilityRuntimePorts['platformFetch']
  registerDisposer?: CapabilityRuntimePorts['registerDisposer']
  analysisRepository?: CapabilityRuntimePorts['analysisRepository']
  analysisCommands?: CapabilityRuntimePorts['analysisCommands']
  notifications?: CapabilityRuntimePorts['notifications']
  webEvidence?: CapabilityRuntimePorts['webEvidence']
  manualMacroReads?: ManualMacroReads
  log?: CapabilityRuntimePorts['log']
}>

/**
 * 平台自动装配调用的入口：只收统一 `CapabilityRuntimePorts` 的窄口。
 *
 * 读口从 `ports.readPorts.get(...)` 取（event-watch / market-watch / funds-ledger / derivatives /
 * sentiment / intelligence / 本能力）；缺某个能力的读口时该域按不可用/缺口降级，不伪造数据。
 */
export function configureMacroResearchRuntime(
  ports: MacroResearchPlatformPorts | undefined
): MacroResearchRuntimeLifecycle | undefined {
  if (ports === undefined) {
    configuredRuntime = undefined
    configuredMacroResearchLifecycle?.dispose()
    configuredMacroResearchLifecycle = undefined
    return undefined
  }
  configuredRuntime = macroResearchRuntimeFromPlatformPorts(ports)
  if (ports.productId !== undefined && ports.dataDir !== undefined && ports.ipc !== undefined) {
    configureMacroResearchIpc({
      productId: ports.productId,
      dataDir: ports.dataDir,
      ipc: ports.ipc,
      ...(ports.manualMacroReads === undefined ? {} : { manualMacroReads: ports.manualMacroReads })
    })
  }
  configuredMacroResearchLifecycle?.dispose()
  configuredMacroResearchLifecycle = installMacroResearchRuntime(ports)
  return configuredMacroResearchLifecycle
}

export function macroResearchRuntimeConfigured(): boolean {
  return configuredRuntime !== undefined
}

type MacroResearchIntelligenceReads = Readonly<{
  listItems?: MacroResearchReadPorts['listItems']
  listRevisions?: MacroResearchReadPorts['listRevisions']
  readItem?: MacroResearchReadPorts['readItem']
  getEvidenceExcerpt?: (input: Parameters<NonNullable<MacroResearchReadPorts['evidence']>['getEvidenceExcerpt']>[0]) =>
    ReturnType<NonNullable<MacroResearchReadPorts['evidence']>['getEvidenceExcerpt']>
  queryNewsSentiment?: (input: Parameters<NonNullable<MacroResearchReadPorts['queryNewsSentiment']>['query']>[0]) =>
    ReturnType<NonNullable<MacroResearchReadPorts['queryNewsSentiment']>['query']>
  listLatestNewsSentiment?: NonNullable<MacroResearchReadPorts['latestNewsSentiment']>
  getSourceHealth?: NonNullable<MacroResearchReadPorts['getSourceHealth']>
  queryMonkeyHandoffEvents?: NonNullable<MacroResearchReadPorts['queryMonkeyHandoffEvents']>
}>

function macroResearchRuntimeFromPlatformPorts(ports: MacroResearchPlatformPorts): MacroResearchRuntimePorts {
  const readPorts = ports.readPorts
  const eventWatch = readPorts?.get<Readonly<{
    queryMarketCalendarMonth?: NonNullable<MacroResearchReadPorts['queryMarketCalendarMonth']>
    queryMacroReleases?: NonNullable<MacroResearchReadPorts['queryMacroReleases']>
  }>>('event-watch')
  const macroOwn = readPorts?.get<Readonly<{
    queryMacroMarketSnapshot?: NonNullable<MacroResearchReadPorts['queryMacroMarketSnapshot']>
    queryMacroRatesSnapshot?: NonNullable<MacroResearchReadPorts['queryMacroRatesSnapshot']>
    queryPolicyPath?: NonNullable<MacroResearchReadPorts['queryPolicyPath']>
  }>>('macro-research')
  const marketWatch = readPorts?.get<Readonly<{
    queryCrossAssetSnapshot?: MacroResearchReadPorts['queryCrossAssetSnapshot']
    getCrossAssetQueryFailure?: NonNullable<MacroResearchReadPorts['getCrossAssetQueryFailure']>
    queryMarketDivergence?: NonNullable<MacroResearchReadPorts['queryMarketDivergence']>
    queryMacroMarketSnapshot?: NonNullable<MacroResearchReadPorts['queryMacroMarketSnapshot']>
    queryUsEquityQuote?: NonNullable<MacroResearchReadPorts['queryUsEquityQuote']>
  }>>('market-watch')
  const fundsLedger = readPorts?.get<Readonly<{
    queryCapitalConditionsSnapshot?: MacroResearchReadPorts['queryCapitalConditionsSnapshot']
  }>>('funds-ledger')
  const derivatives = readPorts?.get<Readonly<{ funding?: MacroResearchReadPorts['funding'] }>>('derivatives')
  const sentimentReads = readPorts?.get<Readonly<{ queryFearGreedSnapshot?: MacroResearchReadPorts['sentiment']['queryFearGreedSnapshot'] }>>('sentiment')
  const intelligence = readPorts?.get<MacroResearchIntelligenceReads>('intelligence')
  // intelligence 读口的 readItem 是晚绑定 getter：这里包一层在调用时现取，不把 configure 那刻的 undefined 钉死。
  const readItem: MacroResearchReadPorts['readItem'] = intelligence === undefined ? undefined : {
    read: itemId => intelligence.readItem?.read(itemId) ?? { state: 'not-found' as const },
    invalidate: () => intelligence.readItem?.invalidate(),
    indexedCount: () => intelligence.readItem?.indexedCount() ?? 0
  }
  const repository = ports.analysisRepository
  const reads: MacroResearchReadPorts = {
    ...(eventWatch?.queryMarketCalendarMonth === undefined ? {} : { queryMarketCalendarMonth: eventWatch.queryMarketCalendarMonth }),
    ...(macroOwn?.queryMacroMarketSnapshot === undefined && marketWatch?.queryMacroMarketSnapshot === undefined
      ? {}
      : { queryMacroMarketSnapshot: macroOwn?.queryMacroMarketSnapshot ?? marketWatch!.queryMacroMarketSnapshot! }),
    ...(macroOwn?.queryMacroRatesSnapshot === undefined ? {} : { queryMacroRatesSnapshot: macroOwn.queryMacroRatesSnapshot }),
    ...(macroOwn?.queryPolicyPath === undefined ? {} : { queryPolicyPath: macroOwn.queryPolicyPath }),
    ...(eventWatch?.queryMacroReleases === undefined ? {} : { queryMacroReleases: eventWatch.queryMacroReleases }),
    ...(intelligence?.queryMonkeyHandoffEvents === undefined ? {} : { queryMonkeyHandoffEvents: intelligence.queryMonkeyHandoffEvents }),
    ...(marketWatch?.queryUsEquityQuote === undefined ? {} : { queryUsEquityQuote: marketWatch.queryUsEquityQuote }),
    queryCrossAssetSnapshot: marketWatch?.queryCrossAssetSnapshot ?? (async () => undefined),
    ...(marketWatch?.getCrossAssetQueryFailure === undefined ? {} : { getCrossAssetQueryFailure: marketWatch.getCrossAssetQueryFailure }),
    ...(marketWatch?.queryMarketDivergence === undefined ? {} : { queryMarketDivergence: marketWatch.queryMarketDivergence }),
    queryCapitalConditionsSnapshot: fundsLedger?.queryCapitalConditionsSnapshot ?? (async () => ({
      state: 'unavailable' as const, failureCode: 'capital-conditions-query-unavailable' as const
    })),
    sentiment: sentimentReads?.queryFearGreedSnapshot === undefined
      ? { queryFearGreedSnapshot: async () => ({ state: 'unavailable' as const, failureCode: 'fear-greed-query-unavailable' as const }) }
      : { queryFearGreedSnapshot: sentimentReads.queryFearGreedSnapshot },
    funding: derivatives?.funding ?? {
      queryFundingRateHistory: async () => ({ state: 'unavailable' as const, failureCode: 'funding-rate-history-query-unavailable' as const }),
      queryOpenInterestHistory: async () => ({ state: 'unavailable' as const, failureCode: 'open-interest-history-query-unavailable' as const })
    },
    ...(intelligence?.getSourceHealth === undefined ? {} : { getSourceHealth: intelligence.getSourceHealth }),
    repository: {
      getEventGroup: (eventGroupId) => {
        const group = repository?.getEventGroup(eventGroupId)
        return group === undefined ? undefined : {
          eventRefs: group.eventRefs,
          groupType: group.groupType as EventGroup['groupType']
        }
      },
      listRuns: () => repository?.listRuns?.() ?? [],
      listSnapshots: (eventGroupId) => (repository?.listSnapshots?.(eventGroupId) ?? []).map(snapshot => ({ asOf: snapshot.asOf }))
    },
    ...(intelligence?.getEvidenceExcerpt === undefined
      ? { evidence: { getEvidenceExcerpt: async () => { throw new Error('macro-research-read-port-missing:evidence') } } }
      : { evidence: { getEvidenceExcerpt: (input) => intelligence.getEvidenceExcerpt!(input) } }),
    ...(intelligence?.queryNewsSentiment === undefined
      ? {}
      : { queryNewsSentiment: { query: (input) => intelligence.queryNewsSentiment!(input) } }),
    listItems: intelligence?.listItems ?? (() => []),
    listRevisions: intelligence?.listRevisions ?? (() => []),
    ...(intelligence?.listLatestNewsSentiment === undefined ? {} : { latestNewsSentiment: intelligence.listLatestNewsSentiment }),
    ...(readItem === undefined ? {} : { readItem }),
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

export async function buildMacroResearchSnapshot(input: AnalysisRunContext): Promise<EvidenceSnapshot> {
  const runtime = configuredRuntime
  if (runtime === undefined) throw new Error(UNCONFIGURED_ERROR)
  const reads = runtime.reads
  const eventGroupId = input.run.eventGroupId
  const asOf = input.now

  const prepared = await prepareSnapshot<MarketAnalysisContextAvailable, SnapshotTrigger, IntelligenceItem>({
    listSnapshots: groupId => reads.repository.listSnapshots(groupId),
    readItems: ({ triggeredItemId }) => {
      if (triggeredItemId !== undefined && reads.readItem !== undefined) {
        const read = reads.readItem.read(triggeredItemId)
        return read.state === 'not-found' ? [] : [read.item]
      }
      return reads.listItems()
    },
    buildContext: async ({ eventGroupId: groupId, asOf: contextAsOf }) =>
      buildMacroAnalysisContext(reads, { eventGroupId: groupId, asOf: contextAsOf }),
    validateContext: context => reads.repository.getEventGroup(context.eventGroupId) === undefined
      ? { state: 'unavailable', errorCode: 'analysis-event-group-not-found' }
      : undefined,
    enrichEventEvidence: async (context) => {
      const group = reads.repository.getEventGroup(context.eventGroupId)
      return group === undefined
        ? context
        : appendAnalysisEventEvidence(context, group, reads.evidence, reads.listRevisions)
    },
    enrichNewsSentiment: async (context, { previousAsOf, asOf: contextAsOf }) => {
      const since = newsSentimentSince(reads.repository.listRuns(), previousAsOf)
      return appendAnalysisNewsSentiment(
        context,
        reads.evidence,
        reads.queryNewsSentiment,
        { timeZone: input.timeZone, asOf: contextAsOf, ...(since === undefined ? {} : { since }) },
        reads.listRevisions
      )
    },
    enrichTriggeredNews: async (context, { triggeredItemId, asOf: contextAsOf, items }) => triggeredNewsForFreeze(context, {
      ...(triggeredItemId === undefined ? {} : { triggeredItemId }),
      items,
      verdict: triggeredItemId === undefined ? undefined : reads.latestNewsSentiment?.(triggeredItemId, contextAsOf),
      query: reads.evidence,
      listRevisions: reads.listRevisions
    }),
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
  const profile = eventTradeProfileOfTriggerKey(input.run.triggerKey)
  const eventTrade = profile === undefined
    ? undefined
    : await buildEventTradeSnapshotAddition({
      profile,
      triggerEventKey: input.run.triggerEventKey ?? null,
      asOf: context.asOf,
      sources: {
        ...(reads.queryMonkeyHandoffEvents === undefined ? {} : { queryMonkeyHandoffEvents: reads.queryMonkeyHandoffEvents }),
        ...(reads.queryMacroReleases === undefined ? {} : { queryMacroReleases: reads.queryMacroReleases }),
        queryCrossAssetSnapshot: reads.queryCrossAssetSnapshot,
        ...(reads.queryUsEquityQuote === undefined ? {} : { queryUsEquityQuote: reads.queryUsEquityQuote })
      }
    })
  const evidenceRefById = new Map(context.evidenceRefs.map(ref => [ref.evidenceRefId, ref]))
  for (const ref of eventTrade?.evidenceRefs ?? []) {
    if (!evidenceRefById.has(ref.evidenceRefId)) evidenceRefById.set(ref.evidenceRefId, ref)
  }
  const mergedEvidenceRefs = [...evidenceRefById.values()]
  const facts = [...context.facts, ...(eventTrade?.facts ?? [])].sort((left, right) =>
    left.domain.localeCompare(right.domain) || left.factId.localeCompare(right.factId))
  const missingDomains = [...context.missingDomains].sort()
  const caveats = [...new Set([...context.caveats, ...(eventTrade?.caveats ?? [])])].sort()
  const evidenceRefs = mergedEvidenceRefs.sort((left, right) =>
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
    sourceHealth: [...context.sourceHealth],
    ...(prepared.trigger === undefined ? {} : { trigger: prepared.trigger }),
    createdAt: runtime.now(),
    policyVersion: runtime.policyVersion
  })
}
