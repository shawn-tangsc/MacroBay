import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import { registerAnalysisRunIpc } from '@platform/desktop/main/analysisRunIpc'

import { MARKET_ANALYSIS_IPC_METHODS, isNewsInterpretationReadInput, isNewsInterpretationRequestInput, type NewsInterpretationReadResult, type NewsInterpretationRequestResult } from '../../../contracts/marketAnalysisIpcContracts'
import { INTELLIGENCE_IPC_METHODS } from '../../../contracts/intelligenceIpcMethods'
import { INTELLIGENCE_PUBLIC_QUERY_METHODS } from '../../../contracts/intelligencePublicQueryMethods'
import { macroCalendarEventContextReaders, macroCalendarEventContextFromReads, projectCalendarContext, type MacroCalendarEventContextQuerySources } from '@capabilities/event-watch'
import { isMarketAnalysisCalendarEventContextInput, isMarketAnalysisSettingsPatchInput, type MarketAnalysisCalendarEventContextInput } from '../../../contracts/marketAnalysisIpcContracts'
import type { MarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { MARKET_ANALYSIS_ERROR_CODES, type AnalysisRun, type EventGroup } from '@capabilities/briefing/browser'
import { isCanonicalSignalTime } from '@capabilities/briefing/browser'
import { isExactDataRecord } from '@capabilities/sentiment'

const PRODUCT_ID = 'market-intelligence'

import type { AnalysisTriggerSource } from '../../../catalogs/analysisTriggerSourcePolicy'
import type { AnalysisSessionSlot } from '@capabilities/shared-contracts'
import type { AnalysisManualModuleId } from '@platform/ai/analysis-run/contracts/analysisRunTargets'
import { marketStateWeeklyPolicy, marketStateWeeklyTriggerKey } from '@capabilities/market-watch'
import { createWeeklyRegimeStarter, weeklyRegimeMergeKeyOf } from '@capabilities/market-watch'
import type { MarketAnalysisSettings } from '@platform/settings/store/marketAnalysisSettings'

/**
 * 产品侧适配层：渠道名、失败码、载荷校验器与日历上下文回调由产品/能力提供，
 * 平台 AR 的 IPC 注册实现（`registerAnalysisRunIpc`）在平台。
 */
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
    getAnalysisSettings?: () => Promise<MarketAnalysisSettings>
    updateAnalysisSettings?: (patch: Readonly<{ enabled?: boolean; providerId?: string; modelId?: string }>) => Promise<MarketAnalysisSettings>
    /** 读者「发送到频道」（旧壳 `registerIntelligenceIpc` 删除时接过）。 */
    sendConclusion?: (input: Readonly<{ analysisRunId: string }>) => Promise<unknown>
    /** 信号读口（旧壳 `registerIntelligencePublicQueryIpc` 删除时接过）。 */
    queryModuleSignalRead?: (input: Readonly<{ asOf: string }>) => Promise<unknown>
  } = {}): void {
  registerAnalysisRunIpc({
    register,
    productId: PRODUCT_ID,
    methods: {
      ...MARKET_ANALYSIS_IPC_METHODS,
      sendAnalysisConclusion: INTELLIGENCE_IPC_METHODS.sendAnalysisConclusion,
      queryModuleSignalRead: INTELLIGENCE_PUBLIC_QUERY_METHODS.queryModuleSignalRead
    },
    repository,
    errorCodes: MARKET_ANALYSIS_ERROR_CODES,
    guards: {
      isSettingsPatchInput: isMarketAnalysisSettingsPatchInput,
      isNewsInterpretationReadInput,
      isNewsInterpretationRequestInput,
      isExactAsOfInput: (value): value is Readonly<{ asOf: string }> =>
        isExactDataRecord(value, ['asOf']) && isCanonicalSignalTime((value as Readonly<{ asOf: string }>).asOf)
    },
    sessions: {
      ...sessions,
      readCalendarEventContext: (payload) =>
        macroCalendarEventContextFromReads(macroCalendarEventContextReaders(calendar, { projectMacroCalendar: projectCalendarContext }), asCalendarEventContextInput(payload))
    }
  })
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
