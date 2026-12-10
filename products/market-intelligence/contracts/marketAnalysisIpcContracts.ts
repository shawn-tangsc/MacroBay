export const MARKET_ANALYSIS_IPC_METHODS = Object.freeze({
  listTimeline: 'marketAnalysis.listTimeline',
  /** 失败页的独立读口：按运行表分页（时间轴游标语义不同，不能合并）。 */
  listFailedRuns: 'marketAnalysis.listFailedRuns',
  getTimelineEntry: 'marketAnalysis.getTimelineEntry',
  getAnalysisRun: 'marketAnalysis.getAnalysisRun',
  /** 这次运行留下的一次次模型调用（只给回答、已脱敏、已限长）。只读。 */
  getAnalysisRunIo: 'marketAnalysis.getAnalysisRunIo',
  /** 这次运行对应哪条会话（按 runId 幂等键查）；没有就明确回 null。只读。 */
  getAnalysisRunSession: 'marketAnalysis.getAnalysisRunSession',
  getSummary: 'marketAnalysis.getSummary',
  listPredictions: 'marketAnalysis.listPredictions',
  startFollowUp: 'marketAnalysis.startFollowUp',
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
  retryCalendarBroadcast: 'marketAnalysis.retryCalendarBroadcast'
} as const)

export type MarketAnalysisIpcMethod = (typeof MARKET_ANALYSIS_IPC_METHODS)[keyof typeof MARKET_ANALYSIS_IPC_METHODS]

/**
 * Closed key set: a patch that names anything else is a boundary error, not a stored field.
 * `enabled` is optional so "only change the model" is expressible; a value of the wrong type or an
 * unknown key is refused rather than coerced, because it would otherwise persist as a silent default.
 */
export function isMarketAnalysisSettingsPatchInput(value: unknown): value is Readonly<{ enabled?: boolean; providerId?: string; modelId?: string }> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return false
  const candidate = value as Record<string, unknown>
  const keys = Object.keys(candidate)
  if (keys.some(key => !['enabled', 'providerId', 'modelId'].includes(key))) return false
  if (keys.length === 0) return false
  if (candidate.enabled !== undefined && typeof candidate.enabled !== 'boolean') return false
  if (candidate.providerId !== undefined && (typeof candidate.providerId !== 'string' || candidate.providerId.length > 200)) return false
  if (candidate.modelId !== undefined && (typeof candidate.modelId !== 'string' || candidate.modelId.length > 200)) return false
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

/**
 * 按条「AI 解读」的请求结果契约（R37 §9.4）。
 *
 * 端点为两件事负责：请求能不能排上、排上了是哪一条运行。模型跑成没跑成不归它（那是结果条与
 * 失败通知的事）。码是闭集：表外的码一律落默认，**不许把 `analysis-*` 全量直通**——界面每加一个
 * 码就要加一句，而多数码读者无从行动。
 */
export const NEWS_INTERPRETATION_FAILURE_CODES = Object.freeze({
  notEnabled: 'analysis-not-enabled',
  providerNotReady: 'analysis-provider-not-ready',
  requestUnavailable: 'analysis-initial-request-unavailable',
  requestFailed: 'analysis-initial-request-failed',
  eventGroupNotFound: 'analysis-event-group-not-found'
} as const)

export type NewsInterpretationFailureCode = (typeof NEWS_INTERPRETATION_FAILURE_CODES)[keyof typeof NEWS_INTERPRETATION_FAILURE_CODES]

/** 事实不够时还能说清是哪一种——两份可查原因都指向「我们的问题」，阅读动作是「查看原因」。 */
export const NEWS_INTERPRETATION_INSUFFICIENT_REASONS = Object.freeze({
  triggerEvidenceMissing: 'trigger-evidence-missing',
  marketFactsBelowMinimum: 'market-facts-below-minimum'
} as const)

export type NewsInterpretationInsufficientReason = (typeof NEWS_INTERPRETATION_INSUFFICIENT_REASONS)[keyof typeof NEWS_INTERPRETATION_INSUFFICIENT_REASONS]

/** 本来就不该单独解读的三档：条目不存在 / 源不在覆盖范围 / 过不了可分析过滤。 */
export const NEWS_INTERPRETATION_NOT_ELIGIBLE_REASONS = Object.freeze({
  itemNotFound: 'item-not-found',
  sourceNotCovered: 'source-not-covered',
  itemNotEligible: 'item-not-eligible',
  /**
   * 条目在库里、标题却没落库（v5 之前的行）。
   *
   * 与 `item-not-found` 是两件事：这条新闻**存在**，只是我们没把它叫什么记下来。身份行
   * 「…… 收到 来源：标题」少一半读者读不懂，所以宁可明说，也不拼一个空标题蒙过去。
   */
  titleNotRecorded: 'news-title-not-recorded'
} as const)

export type NewsInterpretationNotEligibleReason = (typeof NEWS_INTERPRETATION_NOT_ELIGIBLE_REASONS)[keyof typeof NEWS_INTERPRETATION_NOT_ELIGIBLE_REASONS]

/** 已有解读依据的范围：界面在 11px 那行只用 `factCount`，写「N 条证据」用 `evidenceRefCount`（两者不相等）。 */
export type NewsInterpretationEvidenceScope = Readonly<{
  asOf: string
  dataCutoff: string
  factCount: number
  evidenceRefCount: number
  domains: readonly string[]
}>

/**
 * 最近一次按条运行结束了、但没有正文：读者点过这一条，等到的是失败。
 *
 * 没有这一档，失败在界面上只能表现为「正在生成」停在那里——运行结束、摘要没有，只读接口回
 * `none`，界面分不出「还没点过」和「点了、失败了」。`failureCode` 是运行自己的码（取消这类
 * 终态没有码时为 null），界面按它决定「再试一次」还是「去看原因」。
 */
export type NewsInterpretationLastRun = Readonly<{
  runId: string
  status: 'failed' | 'invalid-output' | 'cancelled' | 'stale' | 'superseded'
  failureCode: string | null
  /** 运行结束时刻；旧记录可能只有排队时刻。 */
  finishedAt: string | null
}>

/**
 * 只读结果（R37 §9.2 / §9.3）：判断「查看 / 再次解读」只比 `evidenceFingerprint` 与
 * `currentEvidenceFingerprint` 这一对；`snapshotHash` 随结果返回但**只作审计**。
 *
 * **按 `state` 收窄**：`available` 与（写端点的）`already-available` 里 `summaryId` 非空——
 * 「available」的定义就是「有已发布摘要、且此刻读得到」：摘要行会被保留策略删掉，而运行行可能
 * 因为被别的账本引用而留下来；只回 `runId` 就是「成功但空节」，正是这一节存在的理由要避免的。
 */
export type NewsInterpretationReadResult =
  | Readonly<{
    itemId: string
    state: 'none'
    /** 此刻会冻结成的证据指纹；算不出来（这条建不出证据引用）时为 null。 */
    currentEvidenceFingerprint: string | null
    /** 指纹算不出来时的具名原因（`item-not-found`/`no-group`/`fingerprint-timeout`/上游码）。 */
    currentEvidenceFingerprintReason?: string
    /** 最近一次按条运行失败了才有：界面据此显示失败态并给重试，而不是停在「正在生成」。 */
    lastRun?: NewsInterpretationLastRun
  }>
  | Readonly<{
    itemId: string
    state: 'in-flight'
    runId: string
    currentEvidenceFingerprint: string | null
    /** 指纹算不出来时的具名原因（`item-not-found`/`no-group`/`fingerprint-timeout`/上游码）。 */
    currentEvidenceFingerprintReason?: string
  }>
  | Readonly<{
    itemId: string
    state: 'available'
    runId: string
    /** 正文的入口：`getSummary({ id })` 收的就是它。 */
    summaryId: string
    generatedAt: string
    snapshotHash: string
    dataAsOf: string
    evidenceScope: NewsInterpretationEvidenceScope
    evidenceFingerprint: string
    currentEvidenceFingerprint: string | null
    /** 指纹算不出来时的具名原因（`item-not-found`/`no-group`/`fingerprint-timeout`/上游码）。 */
    currentEvidenceFingerprintReason?: string
    /** 触发事实在快照里的显示名（标题）。界面按 `subjectLabel ?? subject` 取值。 */
    subjectLabel?: string
  }>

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

/** `not-ready` 与 `failed` 的闭集（§9.4）：表外的码一律落默认，不把 `analysis-*` 全量直通。 */
export type NewsInterpretationNotReadyCode =
  | typeof NEWS_INTERPRETATION_FAILURE_CODES.notEnabled
  | typeof NEWS_INTERPRETATION_FAILURE_CODES.providerNotReady
  | typeof NEWS_INTERPRETATION_FAILURE_CODES.requestUnavailable

export type NewsInterpretationFailedCode =
  | typeof NEWS_INTERPRETATION_FAILURE_CODES.requestFailed
  | typeof NEWS_INTERPRETATION_FAILURE_CODES.eventGroupNotFound

/**
 * 写端点 `marketAnalysis.requestNewsInterpretation` 的结果（§1.1）。
 *
 * `already-available` 与只读的 `available` 同一个收窄规则：`summaryId` 必填，且它指向的那条摘要
 * 必须真的读得到——否则渲染不出正文就是「成功但空节」。
 */
export type NewsInterpretationRequestResult =
  | Readonly<{ state: 'queued'; itemId: string; runId?: string }>
  | Readonly<{
    state: 'already-available'
    itemId: string
    runId: string
    summaryId: string
    generatedAt: string
    snapshotHash: string
    dataAsOf: string
    evidenceScope: NewsInterpretationEvidenceScope
    evidenceFingerprint: string
  }>
  | Readonly<{ state: 'in-flight'; itemId: string; runId?: string }>
  | Readonly<{ state: 'no-judgment'; itemId: string }>
  | Readonly<{
    state: 'insufficient-facts'
    itemId: string
    details: Readonly<{
      reason: NewsInterpretationInsufficientReason
      /** 具体是哪一步没建出证据（`item-not-found` / `no-group` / `fingerprint-timeout` / 上游 errorCode）。
       *  读者句子仍用 `reason`；这一项给界面与日志定位，不再只剩「建不出来」。 */
      detail?: string
      marketFactCount?: number
      minimum?: number
    }>
  }>
  | Readonly<{ state: 'not-eligible'; itemId: string; reason: NewsInterpretationNotEligibleReason }>
  | Readonly<{ state: 'not-ready'; itemId: string; failureCode: NewsInterpretationNotReadyCode }>
  | Readonly<{ state: 'failed'; itemId: string; failureCode: NewsInterpretationFailedCode }>
