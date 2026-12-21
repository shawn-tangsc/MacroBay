import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import { latestAttemptView } from '@platform/ai/analysis-run/run/latestAttemptView'
import { analysisRunDisplayStatusOf } from '@platform/ai/analysis-run/run/runFailureDisplay'

import { MARKET_ANALYSIS_IPC_METHODS, isNewsInterpretationReadInput, isNewsInterpretationRequestInput, type NewsInterpretationReadResult, type NewsInterpretationRequestResult } from '../../../contracts/marketAnalysisIpcContracts'
import { macroCalendarEventContextReaders, macroCalendarEventContextFromReads, type MacroCalendarEventContextQuerySources } from '@capabilities/event-watch'
import { projectMacroCalendar } from '../../../public-query/marketAnalysisContextProjection'
import { isMarketAnalysisCalendarEventContextInput, isMarketAnalysisSettingsPatchInput, type MarketAnalysisCalendarEventContextInput } from '../../../contracts/marketAnalysisIpcContracts'
import type { MarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { MARKET_ANALYSIS_ERROR_CODES, type AnalysisRun, type EventGroup } from '@capabilities/briefing/browser'

const PRODUCT_ID = 'market-intelligence'

import type { AnalysisTriggerSource } from '../../../analysis-runtime/analysisTriggerSourcePolicy'
import type { AnalysisSessionSlot } from '@capabilities/shared-contracts'
import {
  ANALYSIS_WEEKLY_REGIME_RUN_TARGET, isAnalysisManualModuleId, isAnalysisManualRunTarget, type AnalysisManualModuleId
} from '@platform/ai/analysis-run/contracts/analysisRunTargets'
import { marketStateWeeklyPolicy, marketStateWeeklyTriggerKey } from '@capabilities/market-watch'
import { createWeeklyRegimeStarter, weeklyRegimeMergeKeyOf } from '@capabilities/market-watch'
import type { MarketAnalysisSettings } from '@platform/settings/store/marketAnalysisSettings'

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
  sessions: {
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
    /**
     * 复盘区「再试一次」：把某一批（发布时刻 + 手动/自动）再发一次。写口在日历线，
     * 与自动播报同一个 submit / recordBroadcast——这里只转交，不另开通道。
     */
    retryCalendarBroadcast?: (target: Readonly<{ scheduledAt: string; triggerMode: 'manual' | 'auto' }>)
      => Promise<unknown>
    getAnalysisSettings?: () => Promise<MarketAnalysisSettings>
    updateAnalysisSettings?: (patch: Readonly<{ enabled?: boolean; providerId?: string; modelId?: string }>) => Promise<MarketAnalysisSettings>
  } = {}): void {
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.getSummary, (payload) => {
    const summary = repository.getSummary(requiredId(payload, 'id'))
    if (!summary) throw new Error('analysis-summary-not-found')
    return structuredClone(summary)
  })
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.calendarEventContext, (payload) =>
    macroCalendarEventContextFromReads(macroCalendarEventContextReaders(calendar, { projectMacroCalendar }), asCalendarEventContextInput(payload)))
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.getLatestAttempt, () => {
    // 只认市场线的最近一次运行（R39 §5.3）：否则一条新闻解读会冒充「最近一次尝试」。
    // 投影在 `latestAttemptView` 一处（键集与客户端同一份，由守卫钉住）。
    const run = repository.records.latestAttempt({ analysisKind: 'market' })
    if (!run) return null
    return latestAttemptView(run, repository.getSnapshot(run.snapshotId)?.evidenceRefs.length ?? 0, {
      errorCodes: MARKET_ANALYSIS_ERROR_CODES,
      displayStatusOf: analysisRunDisplayStatusOf
    })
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
