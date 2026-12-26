import type {
  AnalysisDomain, AnalysisKind, AnalysisRun, MarketAnalysisContextAvailable, SnapshotTrigger
} from '@capabilities/briefing/browser'
import type { EvidenceSnapshot as PlatformEvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import {
  MARKET_ANALYSIS_CONTRACT_POLICY,
  MARKET_ANALYSIS_CONTEXT_SCHEMA_VERSION,
  MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS
} from '@capabilities/briefing/browser'
import type { IntelligencePipeline } from '@capabilities/data-sources'
import type { CapabilityQueryDispatch } from '@platform/ai/analysis-run/query/capabilityQueryDispatch'
import type { NewsSentimentRecord } from '@capabilities/intelligence'
import { buildMarketAnalysisContext } from './analysisContextQuery'
import type { MarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { appendAnalysisEventEvidence } from '@capabilities/intelligence'
import { appendAnalysisNewsSentiment, newsSentimentSince, type AnalysisNewsSentimentQuery } from '@capabilities/intelligence'
import { collectWebEvidence, webEvidenceQueryOf, withWebEvidence } from '@platform/ai/analysis-run/evidence/webEvidence'
import { triggeredNewsForFreeze } from '@capabilities/intelligence'
import { logAnalysisContextDiagnostic } from '@platform/ai/analysis-run/run/contextDiagnostic'
import {
  prepareSnapshot,
  type SnapshotPreparationSteps
} from '@platform/ai/analysis-run/run/snapshotPreparation'
import { buildEvidenceFingerprint } from '@platform/ai/analysis-run/freeze/hash'
import { buildSwitchedAnalysisSnapshot } from '@platform/ai/analysis-run/run/switchedAnalysisSnapshot'
import { capabilityAnalysisHooksSwitches } from '@capabilities/generated/analysisHooksSwitches'
import { createProductAnalysisHookRegistry } from './analysisHooksAssembly'

type PipelineItem = ReturnType<IntelligencePipeline['listItems']>[number]

/**
 * 这次运行（或「如果现在点一下」）会把什么冻进快照，以及它的两个指纹。
 *
 * **一处实现，三处共用**（架构师裁定 §9.2）：写路径冻结、只读接口算「当前证据」、复用判定。
 * 只读库、不写库、不入队——所以读侧可以放心调它。
 *
 * 两个指纹回答两个不同问题：
 * - `snapshotHash`：是不是同一份冻结记录（含 `asOf` / `dataCutoff`）——**随结果返回，只作审计**；
 * - `evidenceFingerprint`：模型读到的还是不是那一批事实与证据引用——复用与界面判断都用它。
 */
export type EvidenceScope = Readonly<{
  asOf: string
  dataCutoff: string
  factCount: number
  evidenceRefCount: number
  domains: readonly AnalysisDomain[]
}>

export type PreparedMarketAnalysisSnapshot = Readonly<{
  context: MarketAnalysisContextAvailable
  trigger?: SnapshotTrigger
  snapshotHash: string
  evidenceFingerprint: string
  evidenceScope: EvidenceScope
}>

export type PreparationDependencies = Readonly<{
  /** 平台 AR 查询分发（由 `currentCapabilityQueryDispatch()` 组装）；旧字段名保留给现有测试/调用点。 */
  publicQueryService: CapabilityQueryDispatch
  pipeline: Pick<IntelligencePipeline, 'listItems' | 'listRevisions'>
  repository: Pick<MarketAnalysisRepository,
    'getEventGroup' | 'listEventGroups' | 'getSnapshot' | 'getSummaryForRun' | 'listSnapshots' | 'listRuns'
    // #103 读侧：对读端点转交的按条目查询（账本候选 + 锚定组/组内 run，不扫全量）
    | 'listLatestSignalLedgerStates' | 'getRun' | 'listRunsForGroup' | 'listEventGroupsAnchoringItem'>
  newsSentimentQuery?: AnalysisNewsSentimentQuery
  latestNewsSentiment?: (itemId: string, asOf: string) => NewsSentimentRecord | undefined
  /**
   * 按 itemId 读持久化完整条目（架构师 2026-12-02 审）。
   *
   * 快照里那条 `triggered-news:<itemId>` 事实就是从这里取的；按内存取不到时，冻结会以
   * 「建不出触发证据」失败——读者看到的正是「这条新闻的引用建不出来」。
   */
  readItem?: import('@capabilities/intelligence').PersistedNewsItemReader
  /**
   * 冻结前联网取证（用户 2026-12-06 23:3x，A 方案）：只补非数值细节。
   * 没装配就不查；装配了但抓不到，也只是少一条 fact + 一条具名缺口。
   */
  webEvidence?: Readonly<{
    lookup: import('@platform/ai/analysis-run/evidence/webEvidence').WebEvidenceLookup
    now: () => string
    timeoutMs?: number
  }>
  timeZone: () => string
}>

/**
 * S2 切后身份的快照由能力 `buildSnapshot` 产出；冻结/入队只需要它作为 `snapshots.freeze` 的上下文。
 * 到期：S2 全切后 `prepareMarketAnalysisSnapshot` 退场，本函数随 `buildSwitchedAnalysisSnapshot` 一起删除。
 */
function preparedFromSwitchedSnapshot(snapshot: PlatformEvidenceSnapshot): PreparedMarketAnalysisSnapshot {
  const facts = snapshot.facts as MarketAnalysisContextAvailable['facts']
  const domains = [...new Set(facts.map(fact => fact.domain))].sort()
  const context: MarketAnalysisContextAvailable = {
    state: 'available',
    schemaVersion: MARKET_ANALYSIS_CONTEXT_SCHEMA_VERSION,
    profileId: MARKET_ANALYSIS_CONTRACT_POLICY.dataAccessProfileId,
    eventGroupId: snapshot.eventGroupId,
    asOf: snapshot.asOf,
    dataCutoff: snapshot.dataCutoff,
    snapshotId: null,
    snapshotHash: null,
    facts,
    missingDomains: snapshot.missingDomains as MarketAnalysisContextAvailable['missingDomains'],
    caveats: snapshot.caveats,
    evidenceRefs: snapshot.evidenceRefs,
    sourceHealth: snapshot.sourceHealth,
    // 冻结路径不读 domainAccess；读写侧仍走产品旧上下文，等 S2 全切后一并改由能力读口。
    domainAccess: []
  }
  return {
    context,
    ...(snapshot.trigger === undefined ? {} : { trigger: snapshot.trigger as SnapshotTrigger }),
    snapshotHash: snapshot.snapshotHash,
    evidenceFingerprint: buildEvidenceFingerprint({ facts, evidenceRefs: snapshot.evidenceRefs }),
    evidenceScope: {
      asOf: snapshot.asOf,
      dataCutoff: snapshot.dataCutoff,
      factCount: facts.length,
      evidenceRefCount: snapshot.evidenceRefs.length,
      domains
    }
  }
}

export async function prepareMarketAnalysisSnapshot(
  deps: PreparationDependencies,
  input: Readonly<{
    eventGroupId: string
    asOf: string
    /** 主触发条目：只有新闻触发的运行才给，给了就按条目身份强制进快照。 */
    triggeredItemId?: string
    /** 闸门已经取到的触发事件键：写路径传进来，读路径不需要（手动路径本来就是空集）。 */
    triggeredEventKeys?: ReadonlySet<string>
    /** 写路径的触发身份：已切身份在这里走能力 `buildSnapshot`；读路径不传。 */
    triggerKey?: string
    moduleId?: string | null
    analysisKind?: AnalysisKind
  }>
): Promise<PreparedMarketAnalysisSnapshot | Readonly<{ state: 'unavailable'; errorCode: string }>> {
  if (input.triggerKey !== undefined && input.analysisKind !== undefined) {
    const switched = await buildSwitchedAnalysisSnapshot({
      trigger: {
        triggerKey: input.triggerKey,
        moduleId: input.moduleId ?? null,
        analysisKind: input.analysisKind ?? 'market',
        ...(input.triggeredItemId === undefined ? {} : { triggeredItemId: input.triggeredItemId })
      },
      eventGroupId: input.eventGroupId,
      asOf: input.asOf,
      timeZone: deps.timeZone,
      registry: createProductAnalysisHookRegistry(),
      switchedIdentities: capabilityAnalysisHooksSwitches
    })
    if (switched !== undefined) return preparedFromSwitchedSnapshot(switched)
  }
  const steps: SnapshotPreparationSteps<MarketAnalysisContextAvailable, SnapshotTrigger, PipelineItem> = {
    listSnapshots: eventGroupId => deps.repository.listSnapshots(eventGroupId),
    readItems: ({ triggeredItemId }): readonly PipelineItem[] => {
      if (triggeredItemId !== undefined && deps.readItem) {
        const read = deps.readItem.read(triggeredItemId)
        return read.state === 'not-found' ? [] : [read.item]
      }
      return deps.pipeline.listItems()
    },
    buildContext: async ({ eventGroupId, asOf, triggeredEventKeys }) => {
      const context = await buildMarketAnalysisContext(
        { eventGroupId, asOf },
        deps.publicQueryService as never,
        { triggeredEventKeys }
      )
      return context.state === 'available' ? context : { state: 'unavailable', errorCode: context.errorCode }
    },
    logContext: context => logAnalysisContextDiagnostic(context, {
      marker: 'MI_ANALYSIS_MACRO_CONTEXT',
      macroCalendarEventMetric: MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.eventName
    }),
    validateContext: context => deps.repository.getEventGroup(context.eventGroupId) === undefined
      ? { state: 'unavailable', errorCode: 'analysis-event-group-not-found' }
      : undefined,
    enrichEventEvidence: async (context) => {
      const group = deps.repository.getEventGroup(context.eventGroupId)
      return group === undefined
        ? context
        : appendAnalysisEventEvidence(context, group, deps.publicQueryService as never,
          () => deps.pipeline.listRevisions())
    },
    enrichNewsSentiment: async (context, { previousAsOf, asOf }) => {
      const runHistory = deps.repository.listRuns()
      const sentimentSince = newsSentimentSince(runHistory as readonly AnalysisRun[], previousAsOf)
      return appendAnalysisNewsSentiment(context, deps.publicQueryService as never,
        deps.newsSentimentQuery, { timeZone: deps.timeZone(), asOf, ...(sentimentSince ? { since: sentimentSince } : {}) },
        () => deps.pipeline.listRevisions())
    },
    enrichTriggeredNews: async (context, { triggeredItemId, asOf, items }) => triggeredNewsForFreeze(context, {
      triggeredItemId,
      // 触发的这一条从持久化读口取；其余条目只有自动那条链会用到（它自己有输入）。
      items,
      verdict: triggeredItemId ? deps.latestNewsSentiment?.(triggeredItemId, asOf) : undefined,
      query: deps.publicQueryService as never,
      listRevisions: () => deps.pipeline.listRevisions()
    }),
    enrichWebEvidence: async (context) => {
      // 联网取证只在**有事件身份**时发起（发布方 + 指标名），失败不影响这一条分析。
      const web = deps.webEvidence === undefined
        ? undefined
        : await collectWebEvidence({
          query: webEvidenceQueryOf(context.facts as readonly { metric: string; value: unknown; subject?: string }[]),
          lookup: deps.webEvidence.lookup,
          asOf: context.asOf,
          now: deps.webEvidence.now,
          ...(deps.webEvidence.timeoutMs === undefined ? {} : { timeoutMs: deps.webEvidence.timeoutMs })
        })
      return withWebEvidence(context, web)
    }
  }
  return prepareSnapshot(steps, input)
}
