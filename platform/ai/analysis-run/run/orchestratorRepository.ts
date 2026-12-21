import type { AnalysisIoStore } from '../store/ioStore'
import type { MarketAnalysisRetentionInput, MarketAnalysisRetentionResult } from '../store/retention'
import type { AnalysisRun } from '../contracts/analysisRun'
import type { EvidenceSnapshot } from '../contracts/analysisEvidence'
import type { AnalysisSummary, EventGroup, Prediction, TimelineEntry } from '../contracts/analysisOutput'

/** 领域类型收窄由调用方按能力/产品契约传入；平台默认用通用信封形状。 */
export type AnalysisOrchestratorRepository<
  TRun extends AnalysisRun = AnalysisRun,
  TSnapshot extends EvidenceSnapshot = EvidenceSnapshot,
  TSummary extends AnalysisSummary = AnalysisSummary,
  TPrediction extends Prediction = Prediction,
  TTimeline extends TimelineEntry = TimelineEntry,
  TGroupType extends string = string
> = Readonly<{
  getRun: (id: string) => TRun | undefined
  /** 每次模型调用一行的原文存档：提示词在调用之前落盘，回答在回来后回填。 */
  analysisIo?: AnalysisIoStore
  /** The recent runs, for the failure-notice decision. Absent in narrow test doubles. */
  listRuns?: () => readonly TRun[]
  /** 断流重试的当日额度与占用；缺席时（窄测试替身）就不重试。 */
  retry?: Readonly<{
    usedOn: (triggerKey: string, nowIso: string) => string | null
    claim: (runId: string, nowIso: string) => boolean
    record: (runId: string, result: 'succeeded' | 'failed' | 'cancelled') => void
  }>
  getSnapshot?: (id: string) => TSnapshot | undefined
  listSnapshots?: (eventGroupId: string) => readonly TSnapshot[]
  /**
   * 事件组整组形状（`eventRefs` / `groupType` 等）：能力按主体读证据组时直接取，不再窄断言。
   * 领域组类型由调用方用 `TGroupType` 收窄，平台统一端口用默认的 string 开放形状。
   */
  getEventGroup: (id: string) => EventGroup<TGroupType> | undefined
  getSummary?: (id: string) => TSummary | undefined
  /** 时间线分页读口（最新结论/工具读口用）；窄测试替身可不给。 */
  listTimeline?: (input: Readonly<{ eventGroupId?: string; cursor?: string | null; limit?: number }>) => Readonly<{
    items: readonly TTimeline[]
    nextCursor?: string | null
  }>
  /** 某份摘要下的预测列表；窄测试替身可不给。 */
  listPredictions?: (summaryId: string) => readonly TPrediction[]
  /** 平台 AR 的保留期清理（日跑一次）与失败码落库；窄测试替身可不给。 */
  retention?: (input: MarketAnalysisRetentionInput) => MarketAnalysisRetentionResult
  note?: (key: string, value: string) => void
  /** 账本里「上一条已落地判读」的场景序号（按触发键）；窄替身可不给。 */
  latestQueuedReadingScenarioIndex?: (triggerKeys: readonly string[]) => number | undefined
  /** 模块信号读口：按去重键取账本最新行；窄替身可不给。 */
  listLatestSignalLedgerStates?: (changeHashes: readonly string[]) => readonly unknown[]
  /** 模块信号读口：批量取运行状态；窄替身可不给。 */
  getRunsByIds?: (runIds: readonly string[]) => Readonly<Record<string, { status: string; failureCode: string | null }>>
  /** 这次运行为什么跑（判定行的原因码）：自动结论推送按它决定要不要进判定。 */
  triggerReasonOf?: (runId: string) => string | undefined
  /**
   * 这次运行对应的账本行（`change_hash` + 原因码）：舆情档要用它取触发那条新闻的锚点。
   * 没有行回答 `undefined`，**读失败向上抛**——两者在调用方是两种结果。
   */
  triggerOf?: (runId: string) => Readonly<{ changeHash: string; reasonCode: string }> | undefined
  /**
   * 这个组自己的账本行（含证据 JSON）：触发证据注入按 `analysisRunId` 找**这次运行自己**那一行，
   * 阈值与触发值只从那里读，不重算、不补默认值。窄测试替身可以不给。
   */
  listTriggerLedger?: (eventGroupId: string) => readonly Readonly<{
    analysisRunId?: string | null
    decision: string
    evidenceJson?: string | null
    /** 去重键：修订档带 `:rev1` 后缀，正文那句「数被改了」靠它认出（读不到就不写修订）。 */
    changeHash?: string | null
  }>[]
  /**
   * 这个故事的**最新判定**：身份锚点用它的 itemId（与闸门同一读法）。
   * 缺省时不带，退路是从故事键反解创建者（旧行为）。
   */
  latestNewsSentimentByStoryKey?: (storyKey: string, asOf: string) => Readonly<{ itemId: string }> | undefined
  claimRun: (id: string, startedAt: string, onClaimed?: () => void) => boolean
  /** 运行这一行要写什么内容（只读）；窄替身可不给（不给就不开句柄，终态退到公共 API）。 */
  runLogRowFor?: (runId: string, status: 'running' | 'succeeded' | 'failed' | 'abandoned') => Readonly<{
    actorKey: string
    workKey: string
    titleKey: string
    titleParams?: Readonly<Record<string, string | number | boolean | null>>
    payload?: Readonly<Record<string, unknown>>
    moduleId: string | null
    detailRef: Readonly<Record<string, unknown>>
  }> | undefined
  updateRunStatus: (input: { id: string; status: AnalysisRun['status']; completedAt?: string; failureCode?: string; failureDetailCode?: string }) => boolean
  commitSuccessfulAnalysis: (input: {
    runId: string; summary: TSummary; predictions: readonly TPrediction[]; timeline?: TTimeline; recordGroupPointer?: boolean
  }) => void
  /** 新闻线算记录版本用；市场线走组指针。 */
  latestSummaryVersion?: (eventGroupId: string) => number
}>
