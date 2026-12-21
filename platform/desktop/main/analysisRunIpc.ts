/**
 * 平台分析运行（AR）的 IPC 注册实现（§4.1.20.6）。
 *
 * 机制在平台：方法名、失败码表、载荷校验器与日历上下文读取由产品/能力装配从外部注入，
 * 本模块不 import 产品或能力包。渠道名统一由 `methods` 传入，产品只做一层适配。
 */
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import type { MarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { latestAttemptView } from '@platform/ai/analysis-run/run/latestAttemptView'
import { analysisRunDisplayStatusOf } from '@platform/ai/analysis-run/run/runFailureDisplay'
import {
  ANALYSIS_WEEKLY_REGIME_RUN_TARGET,
  isAnalysisManualRunTarget,
  type AnalysisManualModuleId
} from '@platform/ai/analysis-run/contracts/analysisRunTargets'
import type { AnalysisTriggerSource } from '@platform/ai/analysis-run/run/analysisTriggerSourcePolicy'
import type { MarketAnalysisSettings } from '@platform/settings/store/marketAnalysisSettings'

export type AnalysisRunIpcMethodNames = Readonly<{
  getSummary: string
  requestInitialAnalysis: string
  requestNewsInterpretation: string
  readNewsInterpretation: string
  getLatestAttempt: string
  calendarEventContext: string
  getSettings: string
  saveSettings: string
  /** 可选：读者「发送到频道」与分析结论信号读口；旧壳未删时可以不传。 */
  sendAnalysisConclusion?: string
  queryModuleSignalRead?: string
}>

export type AnalysisRunIpcSessionSlot = 'asia' | 'europe' | 'us'

export type AnalysisRunIpcSessions = Readonly<{
  requestInitialAnalysis?: (
    itemId: string | undefined,
    retryRunId: string | undefined,
    mode: 'initial' | 'refresh',
    source: AnalysisTriggerSource,
    options?: Readonly<{ slot?: AnalysisRunIpcSessionSlot; moduleId?: AnalysisManualModuleId }>
  ) => Promise<{ itemId: string; queued: true } | { eventGroupId: string; queued: true }>
  requestWeeklyRegime?: () => Promise<{ state: 'queued'; eventGroupId: string } | { state: 'not-due' }>
  requestGroupCorrection?: (eventGroupId: string, triggerKey?: string, moduleId?: string) => Promise<{ eventGroupId: string; queued: true }>
  readNewsInterpretation?: (itemId: string) => Promise<unknown>
  requestNewsInterpretation?: (itemId: string) => Promise<unknown>
  getAnalysisSettings?: () => Promise<MarketAnalysisSettings>
  updateAnalysisSettings?: (patch: Readonly<{ enabled?: boolean; providerId?: string; modelId?: string }>) => Promise<MarketAnalysisSettings>
  readCalendarEventContext?: (payload: unknown) => unknown
  /** 读者「发送到频道」：按 analysisRunId 现取结论，渲染层传不了正文。 */
  sendConclusion?: (input: Readonly<{ analysisRunId: string }>) => Promise<unknown>
  /** 信号 + 各自分析状态一次读出。 */
  queryModuleSignalRead?: (input: Readonly<{ asOf: string }>) => Promise<unknown>
}>

export type AnalysisRunIpcGuards = Readonly<{
  isSettingsPatchInput: (value: unknown) => value is Readonly<{ enabled?: boolean }>
  isNewsInterpretationReadInput: (value: unknown) => value is Readonly<{ itemId: string }>
  isNewsInterpretationRequestInput: (value: unknown) => value is Readonly<{ itemId: string }>
  /** `{ asOf }` 精确形状 + 规范时刻（守卫由能力包提供）。 */
  isExactAsOfInput?: (value: unknown) => value is Readonly<{ asOf: string }>
}>

export type AnalysisRunIpcRegistration = Readonly<{
  register: ProductIpcRegistrar
  productId: string
  methods: AnalysisRunIpcMethodNames
  repository: MarketAnalysisRepository
  errorCodes: Readonly<Record<string, string>> & Readonly<{ providerError: string }>
  guards: AnalysisRunIpcGuards
  sessions?: AnalysisRunIpcSessions
}>

function requiredId(payload: unknown, key: string): string {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('analysis-invalid-request')
  const value = (payload as Record<string, unknown>)[key]
  if (typeof value !== 'string' || value.length === 0) throw new Error('analysis-invalid-request')
  return value
}

export function registerAnalysisRunIpc(input: AnalysisRunIpcRegistration): void {
  const { register, productId, methods, repository, errorCodes, guards } = input
  const sessions = input.sessions ?? {}

  register(productId, methods.getSummary, (payload) => {
    const summary = repository.getSummary(requiredId(payload, 'id'))
    if (!summary) throw new Error('analysis-summary-not-found')
    return structuredClone(summary)
  })
  register(productId, methods.calendarEventContext, (payload) => {
    if (sessions.readCalendarEventContext === undefined) throw new Error('analysis-invalid-request')
    return sessions.readCalendarEventContext(payload)
  })
  register(productId, methods.getLatestAttempt, () => {
    // 只认市场线的最近一次运行（R39 §5.3）：否则一条新闻解读会冒充「最近一次尝试」。
    // 投影在 `latestAttemptView` 一处（键集与客户端同一份，由守卫钉住）。
    const run = repository.records.latestAttempt({ analysisKind: 'market' })
    if (!run) return null
    return latestAttemptView(run, repository.getSnapshot(run.snapshotId)?.evidenceRefs.length ?? 0, {
      errorCodes,
      displayStatusOf: analysisRunDisplayStatusOf
    })
  })
  register(productId, methods.getSettings, async () => {
    if (!sessions.getAnalysisSettings) throw new Error('analysis-settings-unavailable')
    return sessions.getAnalysisSettings()
  })
  register(productId, methods.saveSettings, async (payload) => {
    if (!sessions.updateAnalysisSettings) throw new Error('analysis-settings-unavailable')
    if (!guards.isSettingsPatchInput(payload)) throw new Error('analysis-invalid-request')
    return sessions.updateAnalysisSettings(payload)
  })
  register(productId, methods.requestInitialAnalysis, async (payload) => {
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
  register(productId, methods.readNewsInterpretation, async (payload) => {
    // 每条命令自己的载荷校验：不认识的形状一律边界错误，不做兼容读取器。
    if (!guards.isNewsInterpretationReadInput(payload)) throw new Error('market-analysis-invalid-input')
    if (!sessions.readNewsInterpretation) throw new Error('analysis-initial-request-unavailable')
    return sessions.readNewsInterpretation(payload.itemId)
  })
  register(productId, methods.requestNewsInterpretation, async (payload) => {
    if (!guards.isNewsInterpretationRequestInput(payload)) throw new Error('market-analysis-invalid-input')
    if (!sessions.requestNewsInterpretation) throw new Error('analysis-initial-request-unavailable')
    return sessions.requestNewsInterpretation(payload.itemId)
  })
  // 两条只在方法名与回调同时给出时注册：旧产品壳还在时可不传，避免重名注册。
  if (methods.sendAnalysisConclusion !== undefined && sessions.sendConclusion !== undefined) {
    register(productId, methods.sendAnalysisConclusion, async (payload) => {
      const analysisRunId = (payload as { analysisRunId?: unknown } | undefined)?.analysisRunId
      if (typeof analysisRunId !== 'string' || analysisRunId.trim().length === 0 || analysisRunId.length > 200) {
        throw new Error('analysisRunId must be a non-empty string of at most 200 characters.')
      }
      return sessions.sendConclusion!({ analysisRunId })
    })
  }
  if (methods.queryModuleSignalRead !== undefined && sessions.queryModuleSignalRead !== undefined) {
    register(productId, methods.queryModuleSignalRead, async (payload) => {
      if (guards.isExactAsOfInput?.(payload) !== true) {
        return { state: 'unavailable', failureCode: 'invalid-as-of' }
      }
      try {
        return await sessions.queryModuleSignalRead!({ asOf: payload.asOf })
      } catch {
        return { state: 'unavailable', failureCode: 'query-failed' }
      }
    })
  }
}
