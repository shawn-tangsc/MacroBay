import { randomUUID } from 'node:crypto'
import type { JobRuntime } from '@platform/jobs'
import { MARKET_ANALYSIS_ERROR_CODES, type AnalysisRun, type EventGroup } from '../../../contracts/marketAnalysisContracts'
import type { IntelligenceItem } from '../schema/intelligenceRecord'
import type { MarketAnalysisRepository } from '../store/marketAnalysisRepository'
import { resolveTriggerKey, type AnalysisTriggerSource } from '../analysis/analysisTriggerSourcePolicy'
import { isNewsSeveritySource } from '../analysis/analysisItemSeverity'
import type { AnalysisSessionSlot } from '../analysis/analysisSchedulePolicy'
import type { AnalysisManualModuleId } from '../../../contracts/analysisRunTargets'
import { FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB } from './marketAnalysisJobIds'
import { createAnalysisRunEnqueuer } from './analysisRunEnqueue'
import { analysisDiagnosticLog, type AnalysisDiagnosticLog } from '../analysis/analysisDiagnosticLog'

/**
 * 产品结构化日志的写入面（`app.log`）。与其它 structured event 同一条路：`console.log`
 * 只落在跑 dev 的终端里，读者点了失败之后我们事后查不到。
 *
 * 两个来源：**装配时装进来的登记点**（`analysisDiagnosticLog`，生产走这条），或调用方显式传
 * `deps.log`（用例走这条）。都没有才退回 stdout。
 */
export type { AnalysisDiagnosticLog }

/** 一条拒绝事实自带的上下文：拒绝属于哪一次请求（哪个组、哪个触发键）。 */
function refusalContextOf(
  deps: Readonly<{ repository: MarketAnalysisRepository; now: () => string; log?: AnalysisDiagnosticLog }>,
  eventGroupId: string,
  triggerKey: string,
  moduleId?: string
): RefusalContext {
  return {
    ...(deps.log === undefined ? {} : { log: deps.log }),
    eventGroupId, triggerKey, ...(moduleId === undefined ? {} : { moduleId }),
    // 被拒要留一行（用户 2026-12-07）：写失败绝不能把请求本身变成另一种失败，只记一条诊断。
    record: (fields) => {
      try {
        deps.repository.appendRequestRefusal({
          id: `mi-rr-${randomUUID()}`, occurredAt: deps.now(), triggerKey,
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
/** 一条拒绝事实自带的上下文：拒绝属于哪一次请求（哪个组、哪个触发键）。 */
type RefusalContext = Readonly<{
  triggerKey: string
  eventGroupId: string
  /** 读者在下拉里选的那一档（子鼠/戌狗…）：没有它，日志只说「某次拒绝」，说不到是哪一档。 */
  moduleId?: string
  log?: AnalysisDiagnosticLog
  /** 把这次拒绝落到 `mi_analysis_request_refusals`（写失败只记诊断，不阻断请求）。 */
  record?: (fields: Readonly<{ reason: string; errorCode: string; sentenceKey: string }>) => void
}>

/**
 * 写一条拒绝事实：有产品日志就进 `app.log`，没有（headless / 窄测试）才退回流。
 *
 * `fields` 里带 `marker`，所以两种通道落到盘上/终端里是**同一条**形状——查日志的人不用记两套。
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

/** 组键按**触发族**走（用户 2026-12-07）：盘口、信号、手动选档各一套，谁也不许借「最近那个组」。 */
function familyGroupKeyOf(
  input: Readonly<{ source: AnalysisTriggerSource; moduleId?: string; slot?: AnalysisSessionSlot }>,
  at: string
): string | undefined {
  const day = at.slice(0, 10)
  if (input.source === 'session-slot' && input.slot !== undefined) return `schedule|${input.slot}|${day}`
  if (input.source === 'manual' && input.moduleId !== undefined) return `manual|${input.moduleId}|${day}`
  return undefined
}

/**
 * 按族键找组，找不到就**新建**（用户 2026-12-07：不许复用「最近一个 open 组」）。
 *
 * 组类型记 `macro`：它不是新闻组，界面因此不会在这类行下面挂「背景新闻」；也不带 subject。
 */
function familyGroupOf(
  deps: Readonly<{ repository: MarketAnalysisRepository; now: () => string }>,
  mergeKey: string
): EventGroup {
  const existing = deps.repository.listEventGroups().find(group => group.mergeKey === mergeKey)
  if (existing !== undefined) return existing
  const at = deps.now()
  const group: EventGroup = {
    id: `mi-eg-${randomUUID()}`, schemaVersion: 1, status: 'open', groupType: 'macro', mergeKey,
    firstObservedAt: at, lastObservedAt: at, reviewDeadlineAt: at, eventRefs: [],
    triggerCount: 0, reviewCount: 0, currentSummaryId: null, supersededByGroupId: null,
    revision: 1, createdAt: at, updatedAt: at
  }
  deps.repository.appendEventGroup(group)
  return group
}

// Product-owned manual retry policy: an observation timeout never ends the background job.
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

export function createInitialMarketAnalysisRequest(deps: {
  repository: MarketAnalysisRepository
  jobRuntime: JobRuntime
  listItems: () => IntelligenceItem[]
  /**
   * 平台的落盘日志（`app.log`）。拒绝事实必须写进这里：`console.log` 只落在跑 dev 的那个终端里，
   * 事后 grep 不到（2026-12-07：读者点「立即分析」失败，界面写着「原因已记进诊断日志」，
   * 而 `app.log` 里这个 marker 一条都没有）。缺席（headless / 窄测试）才退回 stdout。
   */
  log?: AnalysisDiagnosticLog
  /** 建组读当刻的情绪判定，所以允许异步；同步实现（测试与无判定装配）照样能用。 */
  createGroup: (itemId: string) => EventGroup | Promise<EventGroup>
  now: () => string
  /** The capability's switch. Absent (headless/test wiring) leaves the request ungated. */
  isEnabled?: () => Promise<boolean>
  /**
   * 读者选好的模型还在不在。排冻结之前就问：没有模型时排上去也只会失败，
   * 而失败原因会晚一步才出现，读者看到的是「点了没反应」。
   *
   * **必填，没有默认值**：漏传时这道门会整道消失，退回「照常入队然后 401」的旧行为。
   * 真的没有模型服务时传 `async () => false`（语义是「没有可用模型」，请求落
   * `analysis-provider-not-ready`），而不是靠可选参数跳过检查。
   */
  hasModel: () => Promise<boolean>
}) {
  const enqueue = createAnalysisRunEnqueuer({ jobRuntime: deps.jobRuntime, repository: deps.repository, now: deps.now })
  return async (
    itemId: string | undefined,
    retryRunId: string | undefined,
    mode: 'initial' | 'refresh',
    source: AnalysisTriggerSource,
    /**
     * 这一次的额外形状（两样都是可选的，但都从这**一个**口子进，不再加第六个位置参数）：
     * `slot` 是定时盘口那一场；`moduleId` 是读者从「立即分析」下拉里选的链路（Chief 2026-12-07）。
     */
    options?: Readonly<{ slot?: AnalysisSessionSlot; moduleId?: AnalysisManualModuleId }>
  ): Promise<{ itemId: string; queued: true; preparing?: true } | { eventGroupId: string; queued: true; preparing?: true }> => {
    if (mode !== 'initial' && mode !== 'refresh') throw new Error('analysis-invalid-request')
    // Asked before anything is written: a disabled capability must not create a group, a freeze job
    // or a run, so there is nothing left behind for a later run to trip over.
    if (deps.isEnabled && !await deps.isEnabled()) throw new Error('analysis-not-enabled')
    // 模型没选好就不排冻结：这个码和按条解读端点共用，界面照着说「还没有可用的模型」，
    // 而不是把「排不上队」当成网络或容量问题（用户 2026-11-20 点重试那次就是这样被吞的）。
    if (!await deps.hasModel()) throw new Error(MARKET_ANALYSIS_ERROR_CODES.providerNotReady)
    // `source` is required and has no default: a caller that forgets it must not silently
    // inherit the manual exemption from the gate.
    const triggerKey = resolveTriggerKey(source, mode, options?.slot)
    const previousRun = retryRunId ? deps.repository.getRun(retryRunId) : undefined
    if (retryRunId && (!previousRun || !initialMarketAnalysisRequestPolicy.retryableStatuses.includes(previousRun.status))) throw new Error('analysis-invalid-request')
    const retryGroup = previousRun ? deps.repository.getEventGroup(previousRun.eventGroupId) : undefined
    if (retryRunId && !retryGroup) throw new Error('analysis-invalid-request')
    // 族键只在**不重跑某次运行**时才用：reader 点「重新分析」时目标是那一次运行的组。
    const familyKey = retryRunId === undefined
      ? familyGroupKeyOf({ source, ...(options?.moduleId === undefined ? {} : { moduleId: options.moduleId }), ...(options?.slot === undefined ? {} : { slot: options.slot }) }, deps.now())
      : undefined
    const items = deps.listItems().filter(eligible)
    const item = familyKey !== undefined ? undefined
      : retryGroup ? items.find(candidate => retryGroup.eventRefs.includes(candidate.itemId))
        : itemId ? items.find(candidate => candidate.itemId === itemId)
          : items.sort((left, right) => left.detectedAt.localeCompare(right.detectedAt)).at(-1)
    if (familyKey === undefined && !item) throw new Error('analysis-not-eligible')
    // 族键那条**不依赖条目**：盘口/手动选档本来就没有「合格情报」这回事（用户 2026-11-29 定）。
    const group = familyKey !== undefined ? familyGroupOf(deps, familyKey)
      : retryGroup ?? deps.repository.listEventGroups().find(candidate => candidate.eventRefs.includes(item!.itemId)) ?? await deps.createGroup(item!.itemId)
    const activeFreeze = deps.jobRuntime.listRuns({ handlerId: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB,
      statuses: ['queued', 'running'], payload: { eventGroupId: group.id }, limit: 1 })
    const manual = source === 'manual'
    // The single-flight guard still holds -- a duplicate must not start a second freeze -- but
    // the reader who clicked 重新分析 is asking for the run that is already on its way, so
    // reporting it as queued is the honest answer. Refusing the click with "已有最新分析"
    // told the reader nothing was happening at the exact moment something was.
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
    // 手动入口就是「按当前数据做一次市场分析」：不再因为组是消息面、或缺了新闻触发指针，
    // 就把读者点给市场分析的按钮改道去新闻解读线。新闻解读有自己的写端点
    // （`requestNewsInterpretation`），「一条新闻一份解读」的判定归那条线。
    //
    // 2026-11-20 的事故：市场分析页的手动点击被改道到新闻线，而那条新闻的原始记录已不在
    // 保留期，冻结第一步就失败；界面把它说成「重新分析未成功」，读者只能反复点。
    // 入队与冻结观察是两条手动入口共用的那一段（§9.1）；旧命令对「在飞」返回 queued，语义不变。
    const outcome = await enqueue({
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
 * 冻结失败的上游码 → 读者能行动的那几档。表外的码不直通（`lastError` 可能是任意内部文本），
 * 但也不再静默折成一个通用码：先留一条结构化日志，界面那层的兜底句才说得出口。
 *
 * 这条替换的是「排不上就只说 `analysis-initial-request-failed`」——那句话把模型未就绪、
 * 事实不够、组对不上全说成同一件事，读者无法行动。
 */
const ENQUEUE_FAILURE_CODES = [
  MARKET_ANALYSIS_ERROR_CODES.providerNotReady,
  'analysis-already-available',
  'analysis-not-eligible',
  'analysis-event-group-not-found',
  'analysis-insufficient-data',
  // 原始记录已不在保留期 / 引不出可核对的证据：不是网络或模型问题，重试也不会自己好。
  'analysis-missing-evidence',
  /**
   * 冻结这条链上真会出现的内部校验码（2026-12-01 补）。它们都表示「请求的形状没过检查」，
   * 重试通常不会自己好，但界面必须说得出口是哪一类，而不是一句「请稍后重试」。
   */
  'analysis-invalid-job-payload',
  'analysis-module-id-mismatch',
  'analysis-snapshot-invalid',
  'analysis-run-invalid'
] as const

/**
 * 读者点「重新生成」时的**按组**入口。
 *
 * 为什么必须是单独一条：`requestInitialMarketAnalysis` 的落点是条目——它在所有合格条目里挑一条，
 * 挑不到就抛 `analysis-not-eligible`。而模块信号与定时盘口建的组 `eventRefs` 本来就是空的（信号
 * 不是条目，当初特意没有塞假 itemId），所以「用现在的数据再出一份」这类组永远到不了分析：读者
 * 每点一次都只会收到一句拒绝，界面上看起来就是「按钮没用」。
 *
 * 语义与手动纠正一致（`analysisPhase: 'correction'`）：产出**新**记录、旧摘要原样保留、组指针指向
 * 新记录。不建假条目、不借用别的组、不在旧记录上覆盖。
 *
 * 两级闸与条目入口相同：能力关闭、没有可用模型都在入队之前问，问完才排冻结——关掉的功能不该留下
 * 任何一行。真跑不了就抛具名码（与 `enqueueFailureCode` 同一张表），不吞。
 */
export function createGroupCorrectionRequest(deps: Readonly<{
  repository: MarketAnalysisRepository
  jobRuntime: JobRuntime
  now: () => string
  /** 平台的落盘日志；与条目入口同一个理由（见 `createInitialMarketAnalysisRequest`）。 */
  log?: AnalysisDiagnosticLog
  /** 能力开关。缺席（headless / 测试装配）表示不设这道门。 */
  isEnabled?: () => Promise<boolean>
  /** 与条目入口同一条：没有可用模型就不要排冻结，否则读者看到的是排上去之后才出现的失败。 */
  hasModel: () => Promise<boolean>
}>): (eventGroupId: string, triggerKey?: string, moduleId?: string, retryOfRunId?: string) => Promise<{ eventGroupId: string; queued: true }> {
  const enqueue = createAnalysisRunEnqueuer({ jobRuntime: deps.jobRuntime, repository: deps.repository, now: deps.now })
  return async (eventGroupId, triggerKey = 'manual.refresh', moduleId, retryOfRunId) => {
    if (deps.isEnabled && !await deps.isEnabled()) throw new Error('analysis-not-enabled')
    if (!await deps.hasModel()) throw new Error(MARKET_ANALYSIS_ERROR_CODES.providerNotReady)
    if (!deps.repository.getEventGroup(eventGroupId)) throw new Error('analysis-event-group-not-found')
    // 单飞：同一组已有在跑的冻结或运行，就是读者这次点击要等的那一次。报 queued 比再排一条诚实
    // ——读者点的是「重出一份」，而那份正在路上。
    const activeFreeze = deps.jobRuntime.listRuns({ handlerId: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB,
      statuses: ['queued', 'running'], payload: { eventGroupId }, limit: 1 })
    const inFlight = activeFreeze.length > 0 || deps.repository.listRuns()
      .some(run => run.eventGroupId === eventGroupId && initialMarketAnalysisRequestPolicy.inFlightStatuses.includes(run.status))
    if (inFlight) return { eventGroupId, queued: true }
    const outcome = await enqueue({
      analysisKind: 'market', eventGroupId, triggerKey, analysisPhase: 'correction', asOf: deps.now(),
      ...(moduleId === undefined ? {} : { moduleId }),
      // 读者重跑：指出被重跑的是哪一条，attempt 跟着它递增（没传就是普通一次纠正）。
      ...(retryOfRunId === undefined
        ? {}
        : { retryOfRunId, attempt: ((deps.repository.getRun(retryOfRunId)?.attempt ?? 1) + 1) })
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
   * **运行内的失败码不是请求级拒绝理由**（2026-12-07 真机）：冻结作业把分析跑了起来、运行自己失败，
   * 作业 `lastError` 于是是 `analysis-invalid-output-schema` 这种运行码——原样抛给渲染层，前端不认识，
   * 读者只看到「请求未成功」。这里统一折成**请求级**的 `analysis-run-rejected`，原码进日志。
   */
  if (RUN_LEVEL_FAILURE_CODES.some(code => errorCode.includes(code))) {
    logRefusal('MI_ANALYSIS_REQUEST_REFUSED', 'warn', { marker: 'MI_ANALYSIS_REQUEST_REFUSED', reason: 'run-rejected', errorCode }, context)
    return 'analysis-run-rejected'
  }
  // 表外的码**原样**带出去（截断，防把任意内部文本整段抛给渲染层），同时留一条结构化日志。
  // 旧写法折成 `analysis-initial-request-failed`，界面只剩「请稍后重试」，把「哪一步没过」
  // 丢在了这一层；渲染层现在按「内部校验没过」说，并把原始码写进 app.log。
  logRefusal('MI_ANALYSIS_ENQUEUE_UNMAPPED', 'warn', { marker: 'MI_ANALYSIS_ENQUEUE_UNMAPPED', reason: 'enqueue-unmapped', errorCode }, context)
  return errorCode.length > 0 ? errorCode.slice(0, 120) : 'analysis-initial-request-failed'
}

function eligible(item: IntelligenceItem): boolean {
  // 新闻条目**不是市场分析的候选**，这一条是判据、不是运气：它们的解读归按条那条线
  // （`requestNewsInterpretation`），市场线一条都不选。以前挡住的只是新闻源的 `sourceTrust`
  // 恰好不是 high（聚合源）；一个高信任新闻源进了候选，盘口定时就会拿一条新闻去跑市场分析。
  if (isNewsSeveritySource(item.sourceId)) return false
  if (item.sourceTrust !== 'high' || !item.publishedAt) return false
  try {
    const labels = JSON.parse(item.processingLabelsJson ?? '{}')
    return labels.relevanceOutcome === 'full-intelligence' && labels.sentimentEligible === true
  } catch { return false }
}

/**
 * 运行内失败码（读者可以在详情里看到同一条原因）。它们出现在**请求**层说明「这次跑过了但没成」，
 * 不是「请求被拒」——两者对读者的话不一样：前者可以再点一次，后者要看具体为什么。
 */
const RUN_LEVEL_FAILURE_CODES: readonly string[] = Object.freeze([
  'analysis-invalid-output-schema', 'analysis-invalid-json', 'analysis-missing-evidence',
  'analysis-timeout', 'analysis-provider-error', 'analysis-cancelled', 'analysis-empty-answer',
  'analysis-unsafe-output', 'analysis-insufficient-data'
])
