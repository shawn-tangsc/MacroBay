import type {
  AnalysisDomain, MarketAnalysisContextAvailable, SnapshotTrigger
} from '../../../contracts/marketAnalysisContracts'
import type { IntelligencePipeline } from '../application/intelligencePipeline'
import type { MarketIntelligencePublicQueryService } from '../public-query/publicQueryService'
import type { NewsSentimentRecord } from '@capabilities/intelligence'
import { buildMarketAnalysisContext } from '../public-query/marketAnalysisContextQuery'
import type { MarketAnalysisRepository } from '../store/marketAnalysisRepository'
import type { AnalysisRun } from '../../../contracts/marketAnalysisContracts'
import { appendAnalysisEventEvidence } from './analysisEventEvidence'
import { appendAnalysisNewsSentiment, newsSentimentSince, type AnalysisNewsSentimentQuery } from './analysisNewsSentimentEvidence'
import { collectWebEvidence, webEvidenceQueryOf, withWebEvidence } from './analysisWebEvidence'
import { triggeredNewsForFreeze } from './analysisTriggeredNewsFact'
import { freezeAsOfForTriggeredItem } from './analysisFreezeAsOf'
import { buildAnalysisSnapshotHash, buildEvidenceFingerprint } from './analysisHash'
import { logMarketAnalysisContextDiagnostic } from './analysisContextDiagnostic'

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
  publicQueryService: MarketIntelligencePublicQueryService
  pipeline: Pick<IntelligencePipeline, 'listItems' | 'listRevisions'>
  repository: Pick<MarketAnalysisRepository, 'getEventGroup' | 'listEventGroups' | 'getSnapshot' | 'getSummaryForRun' | 'listSnapshots' | 'listRuns'>
  newsSentimentQuery?: AnalysisNewsSentimentQuery
  latestNewsSentiment?: (itemId: string, asOf: string) => NewsSentimentRecord | undefined
  /**
   * 按 itemId 读持久化完整条目（架构师 2026-12-02 审）。
   *
   * 快照里那条 `triggered-news:<itemId>` 事实就是从这里取的；按内存取不到时，冻结会以
   * 「建不出触发证据」失败——读者看到的正是「这条新闻的引用建不出来」。
   */
  readItem?: import('../store/persistedNewsItemReader').PersistedNewsItemReader
  /**
   * 冻结前联网取证（用户 2026-12-06 23:3x，A 方案）：只补非数值细节。
   * 没装配就不查；装配了但抓不到，也只是少一条 fact + 一条具名缺口。
   */
  webEvidence?: Readonly<{
    lookup: import('./analysisWebEvidence').WebEvidenceLookup
    now: () => string
    timeoutMs?: number
  }>
  timeZone: () => string
}>

export async function prepareMarketAnalysisSnapshot(
  deps: PreparationDependencies,
  input: Readonly<{
    eventGroupId: string
    asOf: string
    /** 主触发条目：只有新闻触发的运行才给，给了就按条目身份强制进快照。 */
    triggeredItemId?: string
    /** 闸门已经取到的触发事件键：写路径传进来，读路径不需要（手动路径本来就是空集）。 */
    triggeredEventKeys?: ReadonlySet<string>
  }>
): Promise<PreparedMarketAnalysisSnapshot | Readonly<{ state: 'unavailable'; errorCode: string }>> {
  const previousSnapshot = deps.repository.listSnapshots(input.eventGroupId).at(-1)
  // 这一批条目只读一次：冻结 asOf 要用触发那条的可见时刻，触发事实也要它俩，两处读一次就够。
  const items = input.triggeredItemId !== undefined && deps.readItem
    ? (() => {
        const read = deps.readItem.read(input.triggeredItemId)
        return read.state === 'not-found' ? [] : [read.item]
      })()
    : deps.pipeline.listItems()
  /**
   * 冻结用的 asOf：带触发条目时不许早于那条新闻自己的可见时刻（2026-12-07 那两条 permanent——
   * 信号的 asOf 来自判定，比条目落库还早，`visibleAt <= asOf` 结构上必然不过）。
   * 判据在 `freezeAsOfForTriggeredItem` 一处。这个值同时给快照、给判定读取——两处必须是同一个
   * 时刻，否则「这次分析读到哪一刻的世界」会自己跟自己对不上。
   */
  const asOf = freezeAsOfForTriggeredItem(input.asOf, items.find(item => item.itemId === input.triggeredItemId))
  const built = await callContext(deps, { ...input, asOf })
  if (built.state !== 'available') return built
  logMarketAnalysisContextDiagnostic(built)
  const group = deps.repository.getEventGroup(input.eventGroupId)
  if (!group) return { state: 'unavailable', errorCode: 'analysis-event-group-not-found' }
  const enriched = await appendAnalysisEventEvidence(built, group, deps.publicQueryService,
    () => deps.pipeline.listRevisions())
  const runHistory = deps.repository.listRuns()
  const sentimentSince = newsSentimentSince(runHistory as readonly AnalysisRun[], previousSnapshot?.asOf)
  const withSentiment = await appendAnalysisNewsSentiment(enriched, deps.publicQueryService,
    deps.newsSentimentQuery, { timeZone: deps.timeZone(), asOf, ...(sentimentSince ? { since: sentimentSince } : {}) },
    () => deps.pipeline.listRevisions())
  const triggered = await triggeredNewsForFreeze(withSentiment, {
    triggeredItemId: input.triggeredItemId,
    // 触发的这一条从持久化读口取；其余条目只有自动那条链会用到（它自己有输入）。
    items,
    verdict: input.triggeredItemId ? deps.latestNewsSentiment?.(input.triggeredItemId, asOf) : undefined,
    query: deps.publicQueryService,
    listRevisions: () => deps.pipeline.listRevisions()
  })
  const context = triggered.context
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
  const context2 = withWebEvidence(context, web)
  return {
    context: context2,
    ...(triggered.trigger ? { trigger: triggered.trigger } : {}),
    snapshotHash: buildAnalysisSnapshotHash({
      profileId: context2.profileId, asOf: context2.asOf, dataCutoff: context2.dataCutoff,
      facts: context2.facts, missingDomains: context2.missingDomains, caveats: context2.caveats, evidenceRefs: context2.evidenceRefs
    }),
    evidenceFingerprint: buildEvidenceFingerprint({ facts: context2.facts, evidenceRefs: context2.evidenceRefs }),
    evidenceScope: {
      asOf: context2.asOf, dataCutoff: context2.dataCutoff,
      factCount: context2.facts.length, evidenceRefCount: context2.evidenceRefs.length,
      domains: [...new Set(context2.facts.map(fact => fact.domain))].sort()
    }
  }
}

async function callContext(
  deps: PreparationDependencies,
  input: Readonly<{ eventGroupId: string; asOf: string; triggeredEventKeys?: ReadonlySet<string> }>
): Promise<MarketAnalysisContextAvailable | Readonly<{ state: 'unavailable'; errorCode: string }>> {
  const context = await buildMarketAnalysisContext(
    { eventGroupId: input.eventGroupId, asOf: input.asOf },
    deps.publicQueryService,
    { triggeredEventKeys: input.triggeredEventKeys ?? new Set() }
  )
  return context.state === 'available' ? context : { state: 'unavailable', errorCode: context.errorCode }
}
