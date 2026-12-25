import type { JobRuntime } from '@platform/jobs'

import { ANALYSIS_ERROR_CODES } from '../contracts/analysisErrorCodes'
import type { AnalysisRun } from '../contracts/analysisRun'
import type { EventGroup } from '../contracts/analysisOutput'
import type { AnalysisTriggerSource } from './analysisTriggerSourcePolicy'
import { analysisDiagnosticLog, type AnalysisDiagnosticLog } from './diagnosticLog'
import type { AnalysisRunFreezeEnqueueOutcome } from './enqueue'

export type { AnalysisDiagnosticLog }

/** 只有通用字段的候选条目；领域资格由装配注入的 `isEligible` 判。 */
export type InitialAnalysisCandidate = Readonly<{ itemId: string; detectedAt: string }>

export type InitialAnalysisEnqueueInput = Readonly<{
  analysisKind: 'market' | 'news'
  eventGroupId: string
  triggerKey: string
  analysisPhase: 'initial' | 'review' | 'correction'
  asOf: string
  moduleId?: string
  retryOfRunId?: string
  attempt?: number
  /** 事件组触发：组内哪条事件是触发事件（随冻结载荷写进运行的 triggerEventKey）。 */
  triggeredEventKey?: string
}>

export type InitialAnalysisEnqueue = (input: InitialAnalysisEnqueueInput) => Promise<AnalysisRunFreezeEnqueueOutcome>

/** 一次被拒请求的留痕形状（仓储写入由装配注入）。 */
export type InitialAnalysisRequestRefusal = Readonly<{
  id: string
  occurredAt: string
  triggerKey: string
  moduleId?: string
  reason: string
  errorCode: string
  sentenceKey: string
}>

/** 首次分析/重跑只需要的最小仓储端口（运行、事件组、被拒留痕）。 */
export type InitialAnalysisRequestRepository<TGroupType extends string = string> = Readonly<{
  getRun: (runId: string) => AnalysisRun | undefined
  listRuns: () => readonly AnalysisRun[]
  getEventGroup: (eventGroupId: string) => EventGroup<TGroupType> | undefined
  listEventGroups: () => readonly EventGroup<TGroupType>[]
  appendEventGroup: (group: EventGroup<TGroupType>) => void
  appendRequestRefusal: (row: InitialAnalysisRequestRefusal) => unknown
}>

export type InitialAnalysisRequestOptions = Readonly<{
  slot?: string
  moduleId?: string
}>

/**
 * 首次分析 / 重跑请求的通用策略（状态闭集，不含任何领域路径）。
 */
export const initialMarketAnalysisRequestPolicy = Object.freeze({
  freezeObservationTimeoutMs: 45_000,
  retryableStatuses: ['failed', 'invalid-output', 'cancelled'] as readonly AnalysisRun['status'][],
  blockingStatuses: ['queued', 'running', 'succeeded'] as readonly AnalysisRun['status'][],
  /**
   * Statuses that mean "work for this group is already on its way". A duplicate request must
   * not create a second one, and they are the only statuses a correction refuses.
   */
  inFlightStatuses: ['queued', 'running'] as readonly AnalysisRun['status'][]
})

/** 一条拒绝事实自带的上下文：拒绝属于哪一次请求（哪个组、哪个触发键）。 */
type RefusalContext = Readonly<{
  triggerKey: string
  eventGroupId: string
  moduleId?: string
  log?: AnalysisDiagnosticLog
  /** 把这次拒绝落到请求拒绝表（写失败只记诊断，不阻断请求）。 */
  record?: (fields: Readonly<{ reason: string; errorCode: string; sentenceKey: string }>) => void
}>

function refusalContextOf<TGroupType extends string>(
  deps: Readonly<{
    repository: InitialAnalysisRequestRepository<TGroupType>
    now: () => string
    log?: AnalysisDiagnosticLog
    newRefusalId: () => string
  }>,
  eventGroupId: string,
  triggerKey: string,
  moduleId?: string
): RefusalContext {
  return {
    ...(deps.log === undefined ? {} : { log: deps.log }),
    eventGroupId, triggerKey, ...(moduleId === undefined ? {} : { moduleId }),
    // 被拒要留一行：写失败绝不能把请求本身变成另一种失败，只记一条诊断。
    record: (fields) => {
      try {
        deps.repository.appendRequestRefusal({
          id: deps.newRefusalId(), occurredAt: deps.now(), triggerKey,
          ...(moduleId === undefined ? {} : { moduleId }), ...fields
        })
      } catch (error) {
        deps.log?.('warn', 'MI_ANALYSIS_REFUSAL_NOT_RECORDED', {
          marker: 'MI_ANALYSIS_REFUSAL_NOT_RECORDED', reason: String((error as Error)?.message ?? error).slice(0, 200)
        })
      }
    }
  }
}

/**
 * 写一条拒绝事实：有落盘日志就进 `app.log`，没有（headless / 窄测试）才退回流。
 * `marker` 保证两种通道落到盘上/终端里是同一条形状。
 */
function logRefusal(marker: string, level: 'warn' | 'error', fields: Readonly<Record<string, unknown>>, context: RefusalContext): void {
  const payload = {
    ...fields,
    triggerKey: context.triggerKey,
    eventGroupId: context.eventGroupId,
    ...(context.moduleId === undefined ? {} : { moduleId: context.moduleId })
  }
  const log = context.log ?? analysisDiagnosticLog()
  if (log === undefined) { console.log(JSON.stringify(payload)); return }
  log(level, marker, payload)
}

/** 组键按**触发族**走：盘口、手动选档各一套，守规矩的调用方不借「最近那个组」。 */
function familyGroupKeyOf(
  input: Readonly<{ source: AnalysisTriggerSource; moduleId?: string; slot?: string }>,
  at: string
): string | undefined {
  const day = at.slice(0, 10)
  if (input.source === 'session-slot' && input.slot !== undefined) return `schedule|${input.slot}|${day}`
  if (input.source === 'manual' && input.moduleId !== undefined) return `manual|${input.moduleId}|${day}`
  return undefined
}

/**
 * 按族键找组，找不到就**新建**（不复用「最近一个 open 组」）。
 * 组类型由装配注入；不带 subject。
 */
function familyGroupOf<TGroupType extends string>(
  deps: Readonly<{
    repository: InitialAnalysisRequestRepository<TGroupType>
    now: () => string
    newEventGroupId: () => string
    familyGroupType: TGroupType
  }>,
  mergeKey: string
): EventGroup<TGroupType> {
  const existing = deps.repository.listEventGroups().find(group => group.mergeKey === mergeKey)
  if (existing !== undefined) return existing
  const at = deps.now()
  const group: EventGroup<TGroupType> = {
    id: deps.newEventGroupId(), schemaVersion: 1, status: 'open', groupType: deps.familyGroupType, mergeKey,
    firstObservedAt: at, lastObservedAt: at, reviewDeadlineAt: at, eventRefs: [],
    triggerCount: 0, reviewCount: 0, currentSummaryId: null, supersededByGroupId: null,
    revision: 1, createdAt: at, updatedAt: at
  }
  deps.repository.appendEventGroup(group)
  return group
}

export type InitialAnalysisRequestDeps<TItem extends InitialAnalysisCandidate, TGroupType extends string> = Readonly<{
  repository: InitialAnalysisRequestRepository<TGroupType>
  jobRuntime: JobRuntime
  listItems: () => readonly TItem[]
  isEligible: (item: TItem) => boolean
  /**
   * 平台的落盘日志（`app.log`）。拒绝事实必须写进这里；缺席（headless / 窄测试）才退回 stdout。
   */
  log?: AnalysisDiagnosticLog
  /** 建组读当刻的判定，所以允许异步；同步实现（测试与无判定装配）照样能用。 */
  createGroup: (itemId: string) => EventGroup<TGroupType> | Promise<EventGroup<TGroupType>>
  now: () => string
  /** 能力开关。缺席（headless/测试装配）表示不设门。 */
  isEnabled?: () => Promise<boolean>
  resolveTriggerKey: (source: AnalysisTriggerSource, mode: 'initial' | 'refresh', slot?: string) => string
  enqueue: InitialAnalysisEnqueue
  /** 冻结作业定义 id：仅用于单飞查询（payload 按 eventGroupId 查正在跑的冻结）。 */
  freezeSnapshotJobId: string
  /** 族组类型（领域值，由装配注入）。 */
  familyGroupType: TGroupType
  newEventGroupId: () => string
  newRefusalId: () => string
}>

/**
 * 首次分析 / 重新分析的条目入口（通用形状）：选条目 → 找/建组 → 单飞与「已有」闸 →
 * 排冻结 → 按结果回报。领域资格、触发键解析、冻结作业身份与组类型全部由调用方注入。
 */
export function createInitialMarketAnalysisRequest<
  TItem extends InitialAnalysisCandidate,
  TGroupType extends string
>(deps: InitialAnalysisRequestDeps<TItem, TGroupType>) {
  return async (
    itemId: string | undefined,
    retryRunId: string | undefined,
    mode: 'initial' | 'refresh',
    source: AnalysisTriggerSource,
    /** `slot` 是定时盘口那一场；`moduleId` 是读者从下拉里选的链路。 */
    options?: InitialAnalysisRequestOptions
  ): Promise<{ itemId: string; queued: true; preparing?: true } | { eventGroupId: string; queued: true; preparing?: true }> => {
    if (mode !== 'initial' && mode !== 'refresh') throw new Error('analysis-invalid-request')
    // Asked before anything is written: a disabled capability must not create a group, a freeze job
    // or a run, so there is nothing left behind for a later run to trip over.
    if (deps.isEnabled && !await deps.isEnabled()) throw new Error('analysis-not-enabled')
    // `source` is required and has no default: a caller that forgets it must not silently
    // inherit the manual exemption from the gate.
    const triggerKey = deps.resolveTriggerKey(source, mode, options?.slot)
    const previousRun = retryRunId ? deps.repository.getRun(retryRunId) : undefined
    if (retryRunId && (!previousRun || !initialMarketAnalysisRequestPolicy.retryableStatuses.includes(previousRun.status))) throw new Error('analysis-invalid-request')
    const retryGroup = previousRun ? deps.repository.getEventGroup(previousRun.eventGroupId) : undefined
    if (retryRunId && !retryGroup) throw new Error('analysis-invalid-request')
    // 族键只在**不重跑某次运行**时才用：读者点「重新分析」时目标是那一次运行的组。
    const familyKey = retryRunId === undefined
      ? familyGroupKeyOf({ source, ...(options?.moduleId === undefined ? {} : { moduleId: options.moduleId }), ...(options?.slot === undefined ? {} : { slot: options.slot }) }, deps.now())
      : undefined
    const items = deps.listItems().filter(deps.isEligible)
    const item = familyKey !== undefined ? undefined
      : retryGroup ? items.find(candidate => retryGroup.eventRefs.includes(candidate.itemId))
        : itemId ? items.find(candidate => candidate.itemId === itemId)
          : items.sort((left, right) => left.detectedAt.localeCompare(right.detectedAt)).at(-1)
    if (familyKey === undefined && !item) throw new Error('analysis-not-eligible')
    // 族键那条**不依赖条目**：盘口/手动选档本来就没有「合格情报」这回事。
    const group = familyKey !== undefined ? familyGroupOf(deps, familyKey)
      : retryGroup ?? deps.repository.listEventGroups().find(candidate => candidate.eventRefs.includes(item!.itemId)) ?? await deps.createGroup(item!.itemId)
    const activeFreeze = deps.jobRuntime.listRuns({ handlerId: deps.freezeSnapshotJobId,
      statuses: ['queued', 'running'], payload: { eventGroupId: group.id }, limit: 1 })
    const manual = source === 'manual'
    // The single-flight guard still holds -- a duplicate must not start a second freeze -- but
    // the reader who clicked 重新分析 is asking for the run that is already on its way, so
    // reporting it as queued is the honest answer.
    const inFlight = activeFreeze.length > 0 ||
      deps.repository.listRuns().some(run => run.eventGroupId === group.id && initialMarketAnalysisRequestPolicy.inFlightStatuses.includes(run.status))
    if (inFlight) {
      if (manual) return familyKey === undefined ? { itemId: item!.itemId, queued: true } : { eventGroupId: group.id, queued: true }
      throw new Error('analysis-already-available')
    }
    // 重新分析 exists to replace the published conclusion, so for a manual correction the
    // remaining "already available" rules are exactly what it is meant to override. Every
    // other caller keeps them: for a data-driven trigger a skip is a budget decision, and for
    // `initial` the freeze boundary enforces the same invariant this gate would.
    const manualCorrection = manual && mode === 'refresh'
    const blockingStatuses = mode === 'refresh'
      ? initialMarketAnalysisRequestPolicy.inFlightStatuses
      : initialMarketAnalysisRequestPolicy.blockingStatuses
    if (!manualCorrection && ((mode === 'initial' && group.currentSummaryId) || deps.repository.listRuns().some(run => run.eventGroupId === group.id && blockingStatuses.includes(run.status)))) throw new Error('analysis-already-available')
    const outcome = await deps.enqueue({
      analysisKind: 'market', eventGroupId: group.id, triggerKey, analysisPhase: mode === 'refresh' ? 'correction' : 'initial', asOf: deps.now(),
      // 选了哪一档就落哪一档：署名、来源分类、徽记、走哪套问题都按这一列取。
      ...(options?.moduleId === undefined ? {} : { moduleId: options.moduleId }),
      // 重跑某一次：指出原运行并递增 attempt（首跑没有这两项，行为不变）。
      ...(previousRun === undefined ? {} : { retryOfRunId: previousRun.id, attempt: previousRun.attempt + 1 })
    })
    if (outcome.state === 'enqueued' || outcome.state === 'in-flight') return familyKey === undefined ? { itemId: item!.itemId, queued: true } : { eventGroupId: group.id, queued: true }
    // 冻结还在跑：这次点击**已经生效**，只是没等到终态。带 `preparing` 回去，界面据此说「正在准备」。
    if (outcome.state === 'preparing') return familyKey === undefined ? { itemId: item!.itemId, queued: true, preparing: true } : { eventGroupId: group.id, queued: true, preparing: true }
    throw new Error(enqueueFailureCode(outcome.errorCode, refusalContextOf(deps, group.id, triggerKey, options?.moduleId)))
  }
}

/**
 * 冻结失败的上游码 → 读者能行动的那几档。表外的码不直通，但也不再静默折成一个通用码：
 * 先留一条结构化日志，界面那层的兜底句才说得出口。
 */
const ENQUEUE_FAILURE_CODES = [
  ANALYSIS_ERROR_CODES.providerNotReady,
  'analysis-already-available',
  'analysis-not-eligible',
  'analysis-event-group-not-found',
  'analysis-insufficient-data',
  // 原始记录已不在保留期 / 引不出可核对的证据：不是网络或模型问题，重试也不会自己好。
  'analysis-missing-evidence',
  // 冻结这条链上真会出现的内部校验码：都表示「请求的形状没过检查」。
  'analysis-invalid-job-payload',
  'analysis-module-id-mismatch',
  'analysis-snapshot-invalid',
  'analysis-run-invalid'
] as const

/**
 * 读者点「重新生成」时的**按组**入口：不依赖条目，用现在的数据再出一份。
 * 语义与手动纠正一致（`analysisPhase: 'correction'`）：产出**新**记录、旧摘要原样保留。
 */
export function createGroupCorrectionRequest<TGroupType extends string>(
  deps: Readonly<{
    repository: InitialAnalysisRequestRepository<TGroupType>
    jobRuntime: JobRuntime
    now: () => string
    log?: AnalysisDiagnosticLog
    isEnabled?: () => Promise<boolean>
    enqueue: InitialAnalysisEnqueue
    freezeSnapshotJobId: string
    newRefusalId: () => string
  }>
): (eventGroupId: string, triggerKey?: string, moduleId?: string, retryOfRunId?: string, triggeredEventKey?: string) => Promise<{ eventGroupId: string; queued: true; preparing?: true }> {
  return async (eventGroupId, triggerKey = 'manual.refresh', moduleId, retryOfRunId, triggeredEventKey) => {
    if (deps.isEnabled && !await deps.isEnabled()) throw new Error('analysis-not-enabled')
    if (!deps.repository.getEventGroup(eventGroupId)) throw new Error('analysis-event-group-not-found')
    // 单飞：同一组已有在跑的冻结或运行，就是读者这次点击要等的那一次。报 queued 比再排一条诚实。
    const activeFreeze = deps.jobRuntime.listRuns({ handlerId: deps.freezeSnapshotJobId,
      statuses: ['queued', 'running'], payload: { eventGroupId }, limit: 1 })
    const inFlight = activeFreeze.length > 0 || deps.repository.listRuns()
      .some(run => run.eventGroupId === eventGroupId && initialMarketAnalysisRequestPolicy.inFlightStatuses.includes(run.status))
    if (inFlight) return { eventGroupId, queued: true }
    const outcome = await deps.enqueue({
      analysisKind: 'market', eventGroupId, triggerKey, analysisPhase: 'correction', asOf: deps.now(),
      ...(moduleId === undefined ? {} : { moduleId }),
      // 读者重跑：指出被重跑的是哪一条，attempt 跟着它递增（没传就是普通一次纠正）。
      ...(retryOfRunId === undefined
        ? {}
        : { retryOfRunId, attempt: ((deps.repository.getRun(retryOfRunId)?.attempt ?? 1) + 1) }),
      ...(triggeredEventKey === undefined ? {} : { triggeredEventKey })
    })
    if (outcome.state === 'enqueued' || outcome.state === 'in-flight') return { eventGroupId, queued: true }
    if (outcome.state === 'preparing') return { eventGroupId, queued: true, preparing: true }
    throw new Error(enqueueFailureCode(outcome.errorCode, refusalContextOf(deps, eventGroupId, triggerKey, moduleId)))
  }
}

function enqueueFailureCode(errorCode: string, context: RefusalContext): string {
  const known = ENQUEUE_FAILURE_CODES.find(code => errorCode.includes(code))
  if (known) return known
  /**
   * **运行内的失败码不是请求级拒绝理由**：冻结作业把分析跑了起来、运行自己失败，
   * 原样抛给渲染层前端不认识。这里统一折成请求级的 `analysis-run-rejected`，原码进日志。
   */
  if (RUN_LEVEL_FAILURE_CODES.some(code => errorCode.includes(code))) {
    logRefusal('MI_ANALYSIS_REQUEST_REFUSED', 'warn', { marker: 'MI_ANALYSIS_REQUEST_REFUSED', reason: 'run-rejected', errorCode }, context)
    return 'analysis-run-rejected'
  }
  // 表外的码**原样**带出去（截断，防把任意内部文本整段抛给渲染层），同时留一条结构化日志。
  logRefusal('MI_ANALYSIS_ENQUEUE_UNMAPPED', 'warn', { marker: 'MI_ANALYSIS_ENQUEUE_UNMAPPED', reason: 'enqueue-unmapped', errorCode }, context)
  return errorCode.length > 0 ? errorCode.slice(0, 120) : 'analysis-initial-request-failed'
}

/**
 * 运行内失败码（读者可以在详情里看到同一条原因）。它们出现在**请求**层说明「这次跑过了但没成」，
 * 不是「请求被拒」。
 */
const RUN_LEVEL_FAILURE_CODES: readonly string[] = Object.freeze([
  ANALYSIS_ERROR_CODES.invalidOutputSchema, ANALYSIS_ERROR_CODES.invalidJson, ANALYSIS_ERROR_CODES.missingEvidence,
  ANALYSIS_ERROR_CODES.timeout, ANALYSIS_ERROR_CODES.providerError, ANALYSIS_ERROR_CODES.cancelled,
  ANALYSIS_ERROR_CODES.emptyAnswer, ANALYSIS_ERROR_CODES.unsafeOutput, ANALYSIS_ERROR_CODES.insufficientData
])
