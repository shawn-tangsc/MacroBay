import { CALENDAR_BROADCAST_RETRY_IPC_METHODS } from '@capabilities/event-watch/browser'

export const MARKET_ANALYSIS_IPC_METHODS = Object.freeze({
  listTimeline: 'marketAnalysis.listTimeline',
  /** 失败页的独立读口：按运行表分页（时间轴游标语义不同，不能合并）。 */
  listFailedRuns: 'marketAnalysis.listFailedRuns',
  getTimelineEntry: 'marketAnalysis.getTimelineEntry',
  getAnalysisRun: 'marketAnalysis.getAnalysisRun',
  /** 这次运行留下的一次次模型调用（只给回答、已脱敏、已限长）。只读。 */
  getAnalysisRunIo: 'marketAnalysis.getAnalysisRunIo',
  getSummary: 'marketAnalysis.getSummary',
  listPredictions: 'marketAnalysis.listPredictions',
  getWorkspaceBinding: 'marketAnalysis.getWorkspaceBinding',
  requestInitialAnalysis: 'marketAnalysis.requestInitialAnalysis',
  /** 按单条新闻发起一次解读（R37）。与旧命令共用服务层核心，但 IPC 语义独立。 */
  requestNewsInterpretation: 'marketAnalysis.requestNewsInterpretation',
  /** 只读：这条新闻有没有已有解读、是哪份证据的——点之前就能决定菜单显示「查看」还是「再次解读」。 */
  readNewsInterpretation: 'marketAnalysis.readNewsInterpretation',
  getLatestAttempt: 'marketAnalysis.getLatestAttempt',
  /** The facts the system holds for one calendar event the reader selected. */
  calendarEventContext: 'marketAnalysis.calendarEventContext',
  /** Whether the capability is on, and which model it may call. */
  getSettings: 'marketAnalysis.getSettings',
  saveSettings: 'marketAnalysis.saveSettings',
  /** 宏观抽屉右上角「叫辰龙解读」（Chief 2026-12-07）：不要求 eventGroupId，模块固定在服务侧。 */
  startManualMacroRead: 'marketAnalysis.startManualMacroRead',
  /** 这个抽屉的两个动作现在能做什么：忙碌与否、有没有可推送的那一条。只读。 */
  getManualMacroState: 'marketAnalysis.getManualMacroState',
  /** 把最近一条宏观手动结论推到已启用通道；没有就用具名原因拒。 */
  pushManualMacroConclusion: 'marketAnalysis.pushManualMacroConclusion',
  /**
   * 殿里复盘区的「再试一次」（用户 2026-12-10）：按 `scheduledAt + triggerMode` 把那一批播报
   * 再发一次。写口在日历线（与自动播报同一条 submit / recordBroadcast），这里只是一扇显式门。
   */
  retryCalendarBroadcast: CALENDAR_BROADCAST_RETRY_IPC_METHODS.retryCalendarBroadcast
} as const)

export type MarketAnalysisIpcMethod = (typeof MARKET_ANALYSIS_IPC_METHODS)[keyof typeof MARKET_ANALYSIS_IPC_METHODS]

/**
 * Closed key set: a patch that names anything else is a boundary error, not a stored field.
 * A value of the wrong type or an unknown key is refused rather than coerced.
 */
export function isMarketAnalysisSettingsPatchInput(value: unknown): value is Readonly<{ enabled?: boolean }> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return false
  const candidate = value as Record<string, unknown>
  const keys = Object.keys(candidate)
  if (keys.some(key => key !== 'enabled')) return false
  if (keys.length === 0) return false
  if (candidate.enabled !== undefined && typeof candidate.enabled !== 'boolean') return false
  return true
}

/**
 * The selected calendar event whose context is being asked for.
 *
 * `month` is part of the request because a 0xRouter event key carries none: without it the read
 * cannot be scoped, so the caller (which knows the month it rendered) must say so.
 */
export type MarketAnalysisCalendarEventContextInput = Readonly<{ eventKey: string; month: string; asOf: string }>

export type MarketAnalysisCalendarEventContextCaveat = 'calendar-unreadable' | 'no-facts-held' | 'insufficient-facts' | 'event-values-missing'

/** What the panel receives: the facts, the evidence behind them, and how complete they are. */
export type MarketAnalysisCalendarEventContextData = Readonly<{
  facts: readonly Readonly<{ factId: string; metric: string; value: string }>[]
  evidenceRefs: readonly string[]
  coverage: 'available' | 'partial' | 'unavailable'
  caveats: readonly MarketAnalysisCalendarEventContextCaveat[]
}>

/** Exact keys, a month that looks like one, and a parseable instant — the same strictness the other
 *  product queries use, so a malformed request fails at the boundary rather than reading nothing. */
export function isMarketAnalysisCalendarEventContextInput(value: unknown): value is MarketAnalysisCalendarEventContextInput {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return false
  const candidate = value as Record<string, unknown>
  if (Object.keys(candidate).sort().join(',') !== 'asOf,eventKey,month') return false
  return typeof candidate.eventKey === 'string' && candidate.eventKey.length > 0
    && typeof candidate.month === 'string' && /^\d{4}-\d{2}$/.test(candidate.month)
    && typeof candidate.asOf === 'string' && Number.isFinite(Date.parse(candidate.asOf))
}

import type {
  NewsInterpretationEvidenceScope,
  NewsInterpretationLastRun,
  NewsInterpretationReadResult
} from '@capabilities/intelligence'

export type {
  NewsInterpretationEvidenceScope,
  NewsInterpretationLastRun,
  NewsInterpretationReadResult
}


/**
 * 只读结果（R37 §9.2 / §9.3）：判断「查看 / 再次解读」只比 `evidenceFingerprint` 与
 * `currentEvidenceFingerprint` 这一对；`snapshotHash` 随结果返回但**只作审计**。
 *
 * **按 `state` 收窄**：`available` 与（写端点的）`already-available` 里 `summaryId` 非空——
 * 「available」的定义就是「有已发布摘要、且此刻读得到」：摘要行会被保留策略删掉，而运行行可能
 * 因为被别的账本引用而留下来；只回 `runId` 就是「成功但空节」，正是这一节存在的理由要避免的。
 */

/**
 * 写端点的载荷：与只读同形，但**各写各的读取器**——一条命令一个读取器，改一条不会悄悄改到另一条。
 */
export function isNewsInterpretationRequestInput(value: unknown): value is Readonly<{ itemId: string }> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return false
  const candidate = value as Record<string, unknown>
  return Object.keys(candidate).length === 1 && typeof candidate.itemId === 'string' && candidate.itemId.length > 0 && candidate.itemId.length <= 200
}

export function isNewsInterpretationReadInput(value: unknown): value is Readonly<{ itemId: string }> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return false
  const candidate = value as Record<string, unknown>
  return Object.keys(candidate).length === 1 && typeof candidate.itemId === 'string' && candidate.itemId.length > 0 && candidate.itemId.length <= 200
}

export {
  NEWS_INTERPRETATION_FAILURE_CODES,
  NEWS_INTERPRETATION_INSUFFICIENT_REASONS,
  NEWS_INTERPRETATION_NOT_ELIGIBLE_REASONS,
  type NewsInterpretationFailedCode,
  type NewsInterpretationFailureCode,
  type NewsInterpretationInsufficientReason,
  type NewsInterpretationNotEligibleReason,
  type NewsInterpretationNotReadyCode,
  type NewsInterpretationRequestResult
} from '@capabilities/intelligence/browser'
