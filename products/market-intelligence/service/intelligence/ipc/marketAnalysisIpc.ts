import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import { latestAttemptView } from '../analysis/latestAttemptView'

import { MARKET_ANALYSIS_IPC_METHODS, isNewsInterpretationReadInput, isNewsInterpretationRequestInput, type NewsInterpretationReadResult, type NewsInterpretationRequestResult } from '../../../contracts/marketAnalysisIpcContracts'
import { rendererBriefingEntryOf } from '../analysis/analysisTimelineBriefing'
import { rendererBroadcastEntryOf, type CalendarBroadcastAttemptRecord, type CalendarBroadcastRecord } from '../analysis/analysisTimelineBroadcast'
import { createAnalysisTimelineService } from '../analysis/analysisTimelineService'
import { createAnalysisFailedRunReader } from '../analysis/analysisFailedRunRead'
import { macroCalendarEventContextReaders, type MacroCalendarEventContextQuerySources } from '../public-query/macroCalendarEventContextReaders'
import { macroCalendarEventContextFromReads } from '../public-query/macroCalendarEventContextAdapter'
import { isMarketAnalysisCalendarEventContextInput, isMarketAnalysisSettingsPatchInput, type MarketAnalysisCalendarEventContextInput } from '../../../contracts/marketAnalysisIpcContracts'
import type { MarketAnalysisRepository } from '../store/marketAnalysisRepository'
import { createAnalysisFollowUpSession, type AnalysisSessionDependencies } from '../analysis/analysisFollowUpSession'
import { analysisRunSessionPolicy } from '../analysis/analysisRunSession'
import { readAnalysisRunRawOutput } from '../analysis/analysisRunRawOutput'
import { MARKET_ANALYSIS_ERROR_CODES, type AnalysisRun, type EventGroup } from '../../../contracts/marketAnalysisContracts'

const PRODUCT_ID = 'market-intelligence'

import type { AnalysisTriggerSource } from '../analysis/analysisTriggerSourcePolicy'
import type { AnalysisSessionSlot } from '../analysis/analysisSchedulePolicy'
import {
  ANALYSIS_WEEKLY_REGIME_RUN_TARGET, isAnalysisManualModuleId, isAnalysisManualRunTarget, type AnalysisManualModuleId
} from '../../../contracts/analysisRunTargets'
import { marketStateWeeklyPolicy, marketStateWeeklyTriggerKey } from '../jobs/marketStateWeeklyRegimeJob'
import { createWeeklyRegimeStarter, weeklyRegimeMergeKeyOf } from '../jobs/marketStateWeeklyRegimeTrigger'
import type { MarketAnalysisSettings } from '../application/marketAnalysisSettings'

/** 重发目标只有两个字段：发布时刻（规范 ISO）与哪一路（手动/自动）。缺一个就整条拒绝。 */
function retryTargetOf(payload: unknown): Readonly<{ scheduledAt: string; triggerMode: 'manual' | 'auto' }> | undefined {
  if (payload === null || typeof payload !== 'object') return undefined
  const raw = payload as Record<string, unknown>
  const scheduledAt = raw.scheduledAt
  const triggerMode = raw.triggerMode
  if (typeof scheduledAt !== 'string' || !Number.isFinite(Date.parse(scheduledAt))) return undefined
  if (triggerMode !== 'manual' && triggerMode !== 'auto') return undefined
  return Object.freeze({ scheduledAt, triggerMode })
}

export function registerMarketAnalysisIpc(register: ProductIpcRegistrar, repository: MarketAnalysisRepository,
  /** The two calendar month queries, so a selected event's context can be read on demand. */
  calendar: MacroCalendarEventContextQuerySources = {},
  sessions: AnalysisSessionDependencies & {
    /** 按 (agentId, runId) 窄查这条运行的会话（与建会话同一个幂等键）；只读。 */
    findAgentSessionByAutomationRef?: (agentId: string, originRef: string) => Promise<{ id: string } | null>
    /**
     * 排一次分析。`options.moduleId` 是读者从「立即分析」下拉里选的链路（Chief 2026-12-07）；
     * 不带就是盘口（酉鸡），与加下拉之前逐字一致。
     */
    requestInitialAnalysis?: (itemId: string | undefined, retryRunId: string | undefined, mode: 'initial' | 'refresh', source: AnalysisTriggerSource, options?: Readonly<{ slot?: AnalysisSessionSlot; moduleId?: AnalysisManualModuleId }>) => Promise<{ itemId: string; queued: true } | { eventGroupId: string; queued: true }>
    /**
     * 读者手动跑一次**周档**（用户 2026-12-13 拍板）：与定时周档共用同一条键、同一套题面与原因码，
     * 所以它写出来的就是「本周那份判断」。本周已有运行返回 `not-due`，不新增第二条预测。
     */
    requestWeeklyRegime?: () => Promise<{ state: 'queued'; eventGroupId: string } | { state: 'not-due' }>
    /** 读者「重新生成」的按组入口：组里没有条目（模块信号、定时盘口建的组）时走这一条。 */
    requestGroupCorrection?: (eventGroupId: string, triggerKey?: string, moduleId?: string) => Promise<{ eventGroupId: string; queued: true }>
    /** 只读：这条新闻有没有已有解读、是哪份证据的（R37）。 */
    readNewsInterpretation?: (itemId: string) => Promise<NewsInterpretationReadResult>
    /** 写：按这条新闻发起一次解读（R37 §1.1）。 */
    requestNewsInterpretation?: (itemId: string) => Promise<NewsInterpretationRequestResult>
    /** 读者时区：时间线的「哪个开盘」按它换算。 */
    timeZone?: () => string
    /**
     * 日报给时间轴的只读投影（架构师 2026-12-04 签）。空/缺省＝这一段没有日报行；
     * **读库失败要抛或返回 unavailable，由调用方按错误态处理**，不许当成「今天没有」。
     */
    readBriefings?: (range: Readonly<{ from: string; to: string }>) => Promise<
      | Readonly<{ state: 'available'; rows: readonly Readonly<{ periodId: string; date: string; status: 'ready' | 'failed'; failedReason?: string; completedAt: string; /** 那一版的导读；缺席＝不画那一行。 */ lede?: string }>[] }>
      | Readonly<{ state: 'unavailable'; failureCode: string; detail?: string }>
    >
    /**
     * 日历播报给时间轴的只读投影（用户 2026-12-04：丑牛播报也要在殿上看到）。同样是三态：
     * `unavailable` 或抛错＝这一栏读不到（**不给这一栏**），`available` + 空数组＝这段确实没有播报。
     * 日历线写自己的库、给这个读口；时间轴不碰那份库。
     *
     * 两个数组**分开**（2026-12-09 Chief 核出来的漏接）：`rows` 只含已发布，殿上「已发布」那一栏
     * 只读它；`attempts` 是复盘用的全部尝试（含失败那一行与失败码），进页面载荷的另一个键。
     */
    readCalendarBroadcasts?: (range: Readonly<{ from: string; to: string }>) => Promise<
      | Readonly<{
          state: 'available'
          rows: readonly CalendarBroadcastRecord[]
          attempts: readonly CalendarBroadcastAttemptRecord[]
        }>
      | Readonly<{ state: 'unavailable'; failureCode: string; detail?: string }>
    >
    /**
     * 复盘区「再试一次」：把某一批（发布时刻 + 手动/自动）再发一次。写口在日历线，
     * 与自动播报同一个 submit / recordBroadcast——这里只转交，不另开通道。
     */
    retryCalendarBroadcast?: (target: Readonly<{ scheduledAt: string; triggerMode: 'manual' | 'auto' }>)
      => Promise<unknown>
    getAnalysisSettings?: () => Promise<MarketAnalysisSettings>
    updateAnalysisSettings?: (patch: Readonly<{ enabled?: boolean; providerId?: string; modelId?: string }>) => Promise<MarketAnalysisSettings>
  } = {}): void {
  const failedRuns = createAnalysisFailedRunReader(repository)
  const service = createAnalysisTimelineService({
    repository,
    timeZone: sessions.timeZone ?? (() => 'UTC'),
    createFollowUpSession: createAnalysisFollowUpSession(sessions)
  })
  // 时间轴 = 分析行（`items`）＋日报行（`briefings`）。日报行不在分析库里：走日报线的只读投影。
  // **入参校验与分页仍在同步段里抛**（坏输入不该变成一个 rejected promise——那会让调用方把
  // 「参数错」当成「读失败」重试）；只有合并那一步是异步的。
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.listTimeline, (payload) => {
    const page = service.listTimeline(asTimelineInput(payload))
    const readBriefings = sessions.readBriefings
    const readBroadcasts = sessions.readCalendarBroadcasts
    if (readBriefings === undefined && readBroadcasts === undefined) return page
    const to = new Date().toISOString().slice(0, 10)
    const from = new Date(Date.now() - 14 * 24 * 60 * 60 * 1_000).toISOString().slice(0, 10)
    // 读失败就是读失败：**不给这一栏**（界面按错误态处理），绝不给空数组冒充「这段没有」。
    const briefings = readBriefings === undefined ? undefined : readBriefings({ from, to }).then(
      (read) => (read.state === 'available' ? read.rows.map(rendererBriefingEntryOf) : undefined), () => undefined
    )
    // 播报那一栏带两样东西：`broadcasts`（已发布，只来自 `list`）与 `broadcastAttempts`（全部尝试，
    // 复盘用）。**两个键**：失败尝试混进已发布那一栏，读者就会以为手机上收到过一条没发出去的消息。
    const broadcasts = readBroadcasts === undefined ? undefined : readBroadcasts({ from, to }).then(
      (read) => (read.state === 'available'
        ? { rows: read.rows.map(rendererBroadcastEntryOf), attempts: read.attempts }
        : undefined), () => undefined
    )
    return Promise.all([briefings, broadcasts]).then(([briefingRows, broadcastColumn]) => ({
      ...page,
      ...(briefingRows === undefined ? {} : { briefings: briefingRows }),
      ...(broadcastColumn === undefined ? {} : { broadcasts: broadcastColumn.rows, broadcastAttempts: broadcastColumn.attempts })
    }))
  })
  // 失败页的独立读口：只读、分页；输入校验与时间轴同一套边界（不认识的形状一律边界错误）。
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.listFailedRuns, (payload) => failedRuns.list(asFailedRunsInput(payload)))
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.getTimelineEntry, (payload) => service.getTimelineEntry(requiredId(payload, 'id')))
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.getAnalysisRun, (payload) => service.getAnalysisRun(requiredId(payload, 'id')))
  // 失败详情两条只读读口（用户 2026-11-30）：读者要回答「为什么失败」，除具名原因外还要能打开那次会话、
  // 看模型回了什么。两条都只读、都按 runId；没有留存不是错误，回空视图而不是抛错。
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.getAnalysisRunIo, (payload) =>
    readAnalysisRunRawOutput(repository.analysisIo?.readByRunId(requiredId(payload, 'id')) ?? []))
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.getAnalysisRunSession, async (payload) => {
    const runId = requiredId(payload, 'id')
    if (!sessions.findAgentSessionByAutomationRef) return { sessionId: null }
    const found = await sessions.findAgentSessionByAutomationRef(analysisRunSessionPolicy.agentId, runId)
    return { sessionId: found?.id ?? null }
  })
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.getSummary, (payload) => service.getSummary(requiredId(payload, 'id')))
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.listPredictions, (payload) => service.listPredictions(requiredId(payload, 'summaryId')))
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.getWorkspaceBinding, (payload) => {
    const eventGroupId = requiredId(payload, 'eventGroupId')
    const group = repository.getEventGroup(eventGroupId)
    if (!group?.currentSummaryId) throw new Error('analysis-not-available')
    const summary = repository.getSummary(group.currentSummaryId)
    if (!summary) throw new Error('analysis-not-available')
    return { agentId: 'crypto-market-analyst', eventGroupId, analysisRunId: summary.analysisRunId, summaryId: summary.id }
  })
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.startFollowUp, (payload) => service.startFollowUp(asFollowUpInput(payload)))
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.calendarEventContext, (payload) =>
    macroCalendarEventContextFromReads(macroCalendarEventContextReaders(calendar), asCalendarEventContextInput(payload)))
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.getLatestAttempt, () => {
    // 只认市场线的最近一次运行（R39 §5.3）：否则一条新闻解读会冒充「最近一次尝试」。
    // 投影在 `latestAttemptView` 一处（键集与客户端同一份，由守卫钉住）。
    const run = repository.records.latestAttempt({ analysisKind: 'market' })
    if (!run) return null
    return latestAttemptView(run, repository.getSnapshot(run.snapshotId)?.evidenceRefs.length ?? 0)
  })
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.retryCalendarBroadcast, async (payload) => {
    const retry = sessions.retryCalendarBroadcast
    const target = retryTargetOf(payload)
    if (retry === undefined) return { state: 'unavailable', reasonCode: 'host-hook-missing' }
    if (target === undefined) return { state: 'unavailable', reasonCode: 'request-invalid' }
    try {
      return await retry(target)
    } catch {
      return { state: 'unavailable', reasonCode: 'submit-error' }
    }
  })
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.getSettings, async () => {
    if (!sessions.getAnalysisSettings) throw new Error('analysis-settings-unavailable')
    return sessions.getAnalysisSettings()
  })
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.saveSettings, async (payload) => {
    if (!sessions.updateAnalysisSettings) throw new Error('analysis-settings-unavailable')
    if (!isMarketAnalysisSettingsPatchInput(payload)) throw new Error('analysis-invalid-request')
    return sessions.updateAnalysisSettings(payload)
  })
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.requestInitialAnalysis, async (payload) => {
    if (!sessions.requestInitialAnalysis) throw new Error('analysis-initial-request-unavailable')
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).some(key => !['retryRunId', 'mode', 'eventGroupId', 'moduleId'].includes(key))) throw new Error('analysis-invalid-request')
    const retryRunId = (payload as { retryRunId?: unknown }).retryRunId
    if (retryRunId !== undefined && (typeof retryRunId !== 'string' || !retryRunId)) throw new Error('analysis-invalid-request')
    const mode = (payload as { mode?: unknown }).mode
    if (mode !== undefined && mode !== 'initial' && mode !== 'refresh') throw new Error('analysis-invalid-request')
    if (mode === 'refresh' && retryRunId !== undefined) throw new Error('analysis-invalid-request')
    const eventGroupId = (payload as { eventGroupId?: unknown }).eventGroupId
    // 「立即分析」的链路下拉（Chief 2026-12-07）与宏观页「叫辰龙解读」都走这一列。
    // 只收白名单里的模块 id——别的值一律当非法请求，不猜、不回落成「无模块」（那会署酉鸡的名）。
    const moduleId = (payload as { moduleId?: unknown }).moduleId
    if (moduleId !== undefined && !isAnalysisManualRunTarget(moduleId)) throw new Error('analysis-invalid-request')
    /**
     * 周档那一项（用户 2026-12-13）：它不走 `requestInitialAnalysis` 的路径——触发键不是
     * `manual.refresh`，而是本周的 `market-state.weekly.<ISO周>`，模块仍是 `market-state`。
     * 与定时周档同一个入口函数，因此「同一周只跑一次」是同一处判据，不需要两边各记一次。
     */
    if (moduleId === ANALYSIS_WEEKLY_REGIME_RUN_TARGET) {
      // 这一项不带条目、不带重跑指针：带着就是形状不对，不猜它想干什么。
      if (eventGroupId !== undefined || retryRunId !== undefined) throw new Error('analysis-invalid-request')
      if (!sessions.requestWeeklyRegime) throw new Error('analysis-initial-request-unavailable')
      const weekly = await sessions.requestWeeklyRegime()
      if (weekly.state === 'not-due') throw new Error('analysis-weekly-already-ran')
      return { eventGroupId: weekly.eventGroupId, queued: true }
    }
    if (eventGroupId !== undefined) {
      // 「重新生成这一条」：同一事件组再分析一次，产生**新**记录；旧记录不动（结论可追溯）。
      // 仍走这一个入口——不是新 IPC，也不在旧记录上覆盖。
      if (typeof eventGroupId !== 'string' || !eventGroupId || retryRunId !== undefined || mode !== undefined) throw new Error('analysis-invalid-request')
      const group = repository.getEventGroup(eventGroupId)
      if (!group) throw new Error('analysis-event-group-not-found')
      const itemId = group.eventRefs[0]
      // 组里没有条目也允许重跑：模块信号与定时盘口建的组 `eventRefs` 本来就是空的（信号不是条目，
      // 当初特意没塞假 itemId）。这一类正是「点了必然被拒」的那类——按组冻结新快照才是它要的动作。
      if (itemId === undefined) {
        if (!sessions.requestGroupCorrection) throw new Error('analysis-initial-request-unavailable')
        // 不带模块时沿用原来的调用形状（老用例按一个参数钉着，多传两个 undefined 会把调用面改掉）。
        return moduleId === undefined
          ? sessions.requestGroupCorrection(eventGroupId)
          : sessions.requestGroupCorrection(eventGroupId, undefined, moduleId as string)
      }
      return sessions.requestInitialAnalysis(itemId, undefined, 'refresh', 'manual')
    }
    if (mode !== 'refresh') return sessions.requestInitialAnalysis(undefined, retryRunId, 'initial', 'manual')
    // 顶层「立即分析」：读者要的是「按现在的数据再出一份」，与有没有新情报无关。
    // 原来这条走条目入口，周末没有合格情报就抛 `analysis-not-eligible`，按钮永远失败；
    // 现在退回「最近一次已发布结论那一组」，按组冻结新快照（新记录、旧记录保留）。
    try {
      // 不选链路时**沿用原来的调用形状**（四个参数）：多传一个 `undefined` 也会把调用面改掉，
      // 老用例按原形状钉着，改动就该是有意为之而不是顺手。
      return moduleId === undefined
        ? await sessions.requestInitialAnalysis(undefined, retryRunId, 'refresh', 'manual')
        : await sessions.requestInitialAnalysis(undefined, retryRunId, 'refresh', 'manual', { moduleId })
    } catch (error) {
      if (!String((error as Error)?.message ?? error).includes('analysis-not-eligible')) throw error
      const newest = repository.listTimeline({ limit: 1 }).items[0]
      if (!newest || !sessions.requestGroupCorrection) throw error
      // 按组重跑也要带上读者选的那一档：模块信号与定时盘口建的组没有条目，走的正是这一条。
      return moduleId === undefined
        ? sessions.requestGroupCorrection(newest.eventGroupId)
        : sessions.requestGroupCorrection(newest.eventGroupId, undefined, moduleId as string)
    }
  })
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.readNewsInterpretation, async (payload) => {
    // 每条命令自己的载荷校验：不认识的形状一律边界错误，不做兼容读取器。
    if (!isNewsInterpretationReadInput(payload)) throw new Error('market-analysis-invalid-input')
    if (!sessions.readNewsInterpretation) throw new Error('analysis-initial-request-unavailable')
    return sessions.readNewsInterpretation(payload.itemId)
  })
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.requestNewsInterpretation, async (payload) => {
    if (!isNewsInterpretationRequestInput(payload)) throw new Error('market-analysis-invalid-input')
    if (!sessions.requestNewsInterpretation) throw new Error('analysis-initial-request-unavailable')
    return sessions.requestNewsInterpretation(payload.itemId)
  })
}

function asFailedRunsInput(payload: unknown): { cursor?: string | null; limit?: number } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return {}
  const value = payload as Record<string, unknown>
  if (value.cursor !== undefined && value.cursor !== null && (typeof value.cursor !== 'string' || !value.cursor)) throw new Error('analysis-invalid-cursor')
  if (value.limit !== undefined && (!Number.isSafeInteger(value.limit) || Number(value.limit) < 1 || Number(value.limit) > 50)) throw new Error('analysis-invalid-request')
  return { ...(typeof value.cursor === 'string' ? { cursor: value.cursor } : {}), ...(value.cursor === null ? { cursor: null } : {}), ...(typeof value.limit === 'number' ? { limit: value.limit } : {}) }
}

function asTimelineInput(payload: unknown): { eventGroupId?: string; cursor?: string | null; limit?: number } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return {}
  const value = payload as Record<string, unknown>
  if (value.eventGroupId !== undefined && (typeof value.eventGroupId !== 'string' || !value.eventGroupId)) throw new Error('analysis-invalid-request')
  if (value.cursor !== undefined && value.cursor !== null && (typeof value.cursor !== 'string' || !value.cursor)) throw new Error('analysis-invalid-cursor')
  if (value.limit !== undefined && (!Number.isSafeInteger(value.limit) || Number(value.limit) < 1 || Number(value.limit) > 50)) throw new Error('analysis-invalid-request')
  return { ...(typeof value.eventGroupId === 'string' ? { eventGroupId: value.eventGroupId } : {}), ...(typeof value.cursor === 'string' ? { cursor: value.cursor } : {}), ...(value.cursor === null ? { cursor: null } : {}), ...(typeof value.limit === 'number' ? { limit: value.limit } : {}) }
}

function requiredId(payload: unknown, key: string): string {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('analysis-invalid-request')
  const value = (payload as Record<string, unknown>)[key]
  if (typeof value !== 'string' || value.length === 0) throw new Error('analysis-invalid-request')
  return value
}

function asCalendarEventContextInput(payload: unknown): MarketAnalysisCalendarEventContextInput {
  // Same throw style as the other guards in this file.
  if (!isMarketAnalysisCalendarEventContextInput(payload)) throw new Error('analysis-invalid-request')
  return payload
}

function asFollowUpInput(payload: unknown): { eventGroupId: string; analysisRunId: string; existingSessionId?: string } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('analysis-invalid-request')
  const value = payload as Record<string, unknown>
  if (Object.keys(value).some(key => !['eventGroupId', 'analysisRunId', 'existingSessionId'].includes(key))) throw new Error('analysis-invalid-request')
  if (typeof value.eventGroupId !== 'string' || !value.eventGroupId || typeof value.analysisRunId !== 'string' || !value.analysisRunId) throw new Error('analysis-invalid-request')
  if (value.existingSessionId !== undefined && (typeof value.existingSessionId !== 'string' || !value.existingSessionId)) throw new Error('analysis-invalid-request')
  return {
    eventGroupId: value.eventGroupId,
    analysisRunId: value.analysisRunId,
    ...(typeof value.existingSessionId === 'string' ? { existingSessionId: value.existingSessionId } : {})
  }
}

/**
 * 手动入口的三条命令接到哪个运行时方法上：按条「AI 解读」两条（R37），加上按组重跑一条。
 *
 * 与 IPC 注册放在一处：注册的会话契约变了，这里跟着变；装配文件只交一次。三条一起给，免得接了
 * 一条忘了另一条——按条解读跑得通、按组重跑却忘了接，就是读者点了没反应。
 */
type AnalysisManualSessions = Readonly<{
  readNewsInterpretation: (itemId: string) => Promise<NewsInterpretationReadResult>
  requestNewsInterpretation: (itemId: string) => Promise<NewsInterpretationRequestResult>
  requestGroupCorrection: (eventGroupId: string, triggerKey?: string, moduleId?: string) => Promise<{ eventGroupId: string; queued: true }>
  requestWeeklyRegime?: () => Promise<{ state: 'queued'; eventGroupId: string } | { state: 'not-due' }>
}>

/** 周档那一跳要的两样：读组/运行，与按组入队（`WeeklyRegimeDeps` 的结构形状）。 */
type WeeklyRegimeRuntime = Readonly<{
  repository: Readonly<{
    listEventGroups: () => readonly EventGroup[]
    appendEventGroup: (group: EventGroup) => void
    listRuns: () => readonly AnalysisRun[]
    /** 本周上一份的结论：手动重跑要靠它判「那份是不是判不出」。 */
    getSummaryForRun: (analysisRunId: string) => { conclusion?: { summary?: string; change?: string; causalChain?: string } } | undefined
  }>
  requestGroupCorrection: (eventGroupId: string, triggerKey?: string, moduleId?: string, retryOfRunId?: string) => Promise<{ eventGroupId: string; queued: true }>
}>

export function analysisManualEntryWiring(runtime: AnalysisManualSessions & WeeklyRegimeRuntime): AnalysisManualSessions {
  /**
   * 周档手动入口**复用**定时那一跳（`createWeeklyRegimeStarter`）：造组、判「这一周跑过没有」、
   * 带 `moduleId: 'market-state'` 入队，全在同一处。另写一份就是两套「一周一次」的判据。
   */
  const startWeekly = createWeeklyRegimeStarter({
    repository: runtime.repository,
    requestGroupCorrection: () => runtime.requestGroupCorrection,
    // 读口可能没接上（老装配 / 夹具）：读不到就是读不到，由 starter 照旧判 not-due，不猜。
    conclusionTextOf: runId => runtime.repository.getSummaryForRun?.(runId)?.conclusion,
    now: () => new Date().toISOString()
  })
  return {
    readNewsInterpretation: itemId => runtime.readNewsInterpretation(itemId),
    requestNewsInterpretation: itemId => runtime.requestNewsInterpretation(itemId),
    requestGroupCorrection: (eventGroupId, triggerKey, moduleId) => runtime.requestGroupCorrection(eventGroupId, triggerKey, moduleId),
    requestWeeklyRegime: async () => {
      const at = new Date()
      const triggerKey = marketStateWeeklyTriggerKey(at)
      const outcome = await startWeekly({
        triggerKey, moduleId: marketStateWeeklyPolicy.moduleId,
        reasonCode: marketStateWeeklyPolicy.reasonCode, requestedAt: at.toISOString(),
        // 手动这一跳才放宽「本周那份判不出 → 再跑一份」；自动补跑不带这个标记（一周一次）。
        allowUnjudgedRerun: true
      })
      if (outcome !== 'queued') return { state: 'not-due' as const }
      const group = runtime.repository.listEventGroups().find(candidate => candidate.mergeKey === weeklyRegimeMergeKeyOf(triggerKey))
      // 入队成功却找不到组：形状已经坏了，说清楚，不编一个 id 回给渲染层。
      if (group === undefined) throw new Error('analysis-weekly-group-missing')
      return { state: 'queued' as const, eventGroupId: group.id }
    }
  }
}
