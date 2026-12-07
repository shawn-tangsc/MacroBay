/**
 * `marketAnalysisTimelineClient` 的形状校验：IPC 回来的东西一律当作 `unknown`，逐字段验，
 * 不合形状就判「读不到」（返回 `undefined` / `null`），绝不放行半成品给渲染层。
 *
 * 2026-11-16 从客户端文件里整块搬出来（那一个文件 579 行、基线 570，只许变小）：判据、
 * 上限常量、白名单、注释全部原样搬，客户端只留「调 IPC + 交给校验器」。
 * 类型反向以 `import type` 取：运行时不构成环。
 */
import { MARKET_ANALYSIS_CONTRACT_POLICY } from '../../../contracts/marketAnalysisContracts'
import type { AnalysisConclusion, AnalysisConclusionDirection } from '../../../contracts/marketAnalysisContracts'
import { SUMMARY_OPTIONAL_FIELDS, SUMMARY_REQUIRED_FIELDS } from './marketAnalysisSummaryWhitelist'
import { marketAnalysisRunViewFields } from './marketAnalysisRunViewFields'
import { marketAnalysisSectionFields } from '../../../contracts/analysisOutputSectionFields'
import { readSessionExtras } from './marketAnalysisSessionNarrativeRead'
import { sanitizeSignalBasis } from './marketAnalysisSignalBasisSanitizer'
import { sanitizeConfidence, sanitizeNarrativeSections } from './marketAnalysisNarrativeSanitizers'
import { marketAnalysisConclusionFields } from '../../../contracts/analysisOutputSectionFields'
import { marketAnalysisChangeFactRequiredKeys, marketAnalysisChangeViewFields } from '../../../contracts/marketAnalysisChangeViewFields'
import {
  isCanonicalTime, isExactRecord, isExactRecordWithOptionals, isNullableScalar, isText, isTextArray,
  MAX_TEXT_LENGTH, readReferenceList, readStringList
} from './marketAnalysisSanitizerPrimitives'
import { marketAnalysisPredictionViewFields } from '../../../contracts/marketAnalysisPredictionViewFields'
import { marketAnalysisTimelineEntryFields } from './marketAnalysisTimelineEntryFields'
import { marketAnalysisTimelinePageFields } from './marketAnalysisTimelinePageFields'
import { sanitizeBriefingEntries } from './marketAnalysisBriefingSanitizer'
import { sanitizeBroadcastEntries } from './marketAnalysisBroadcastSanitizer'
import { marketAnalysisTimelineLimits, timelineItemsWithinLimit } from '../../../contracts/marketAnalysisTimelineLimits'
import type {
  MarketAnalysisBriefingEntry,
  MarketAnalysisChangeView,
  MarketAnalysisSettingsView,
  MarketAnalysisRunDetail,
  MarketAnalysisTimelineDetail,
  MarketAnalysisTimelineEntry,
  MarketAnalysisTimelinePage,
  MarketAnalysisTriggerStatus
} from './marketAnalysisTimelineViews'

/**
 * 一页的上限不是「页面大小」：首页还会补进最多 20 条还没发布的运行，两者相加才是传输上限。
 * 数字与理由都在 `contracts/marketAnalysisTimelineLimits`（服务侧读同一组数）。
 */
const MAX_PAGE_ITEMS = marketAnalysisTimelineLimits.maximumItems

/**
 * 一条结论里最多渲染多少行（事实 / 传导 / 证据 / 预测）。这是**版面与读屏的渲染上限**，
 * 与「一页时间轴能放几条」是两件事——它们曾经共用过一个常量，于是把页面容差提到 70 时
 * 顺手把这里也放宽了，既有用例当场红（`knownFacts` 54 条不再被截到 50）。各归各位。
 */
const MAX_RENDERED_ROWS = 50
/**
 * Bound on a list the model authored: the same ceiling the summary validator upstream enforces, so
 * this side can never refuse a collection the service itself accepted.
 */
const MAX_MODEL_LIST_ITEMS = MARKET_ANALYSIS_CONTRACT_POLICY.maximumCollectionItems
/** Bound on the change list a run detail may carry, mirroring the frozen record. */
const MAX_CHANGE_FACTS = 200

/** 设置那一块的判据搬到 `marketAnalysisSettingsSanitizer`（这份文件贴着行数门禁）；调用点不变。 */
export { sanitizeSettings } from './marketAnalysisSettingsSanitizer'

/** 时间轴一页。可选键（如 `briefings`）由 `marketAnalysisTimelinePageFields` 一处登记。 */
/**
 * 请求被拒那一栏：**整栏要么全认、要么整栏当没带**（一行的形状不对就不能半栏上屏）。
 * 它不是时间轴条目：没有状态机、没有快照，字段就是这七样。
 */
function sanitizeRequestRefusals(value: unknown): NonNullable<MarketAnalysisTimelinePage['refusals']> | undefined {
  if (!Array.isArray(value) || value.length > 200) return undefined
  const rows: NonNullable<MarketAnalysisTimelinePage['refusals']>[number][] = []
  for (const item of value) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return undefined
    const row = item as Record<string, unknown>
    if (!isExactRecord(row, ['id', 'occurredAt', 'triggerKey', 'moduleId', 'reason', 'errorCode', 'sentenceKey'])) return undefined
    if (!isText(row.id) || !isCanonicalTime(row.occurredAt) || !isText(row.triggerKey) || !isText(row.reason) || !isText(row.errorCode) || !isText(row.sentenceKey)) return undefined
    if (row.moduleId !== null && !isText(row.moduleId)) return undefined
    rows.push({ id: row.id, occurredAt: row.occurredAt, triggerKey: row.triggerKey, moduleId: row.moduleId as string | null, reason: row.reason, errorCode: row.errorCode, sentenceKey: row.sentenceKey })
  }
  return rows
}

export function sanitizePage(value: unknown): { state: 'available'; page: MarketAnalysisTimelinePage } | undefined {
  // 允许的键＝必选三把＋可选 `briefings` / `broadcasts`：多出别的键仍是「这一页不是我们认识的形状」。
  if (!isExactRecordWithOptionals(value, marketAnalysisTimelinePageFields.required, marketAnalysisTimelinePageFields.optional)) return undefined
  if (value.schemaVersion !== 1 || !Array.isArray(value.items) || !timelineItemsWithinLimit(value.items.length) || (value.nextCursor !== null && !isText(value.nextCursor))) return undefined
  const items = value.items.map(sanitizeEntry)
  if (items.some((item) => !item)) return undefined
  const briefings = value.briefings === undefined ? undefined : sanitizeBriefingEntries(value.briefings)
  if (value.briefings !== undefined && briefings === undefined) return undefined
  const refusals = value.refusals === undefined ? undefined : sanitizeRequestRefusals(value.refusals)
  if (value.refusals !== undefined && refusals === undefined) return undefined
  const broadcasts = value.broadcasts === undefined ? undefined : sanitizeBroadcastEntries(value.broadcasts)
  if (value.broadcasts !== undefined && broadcasts === undefined) return undefined
  return { state: 'available', page: { schemaVersion: 1, items: items as MarketAnalysisTimelineEntry[], nextCursor: value.nextCursor, ...(briefings === undefined ? {} : { briefings }), ...(broadcasts === undefined ? {} : { broadcasts }), ...(refusals === undefined ? {} : { refusals }) } }
}


/**
 * Codes the renderer can translate; a status carrying anything else is treated as absent.
 *
 * This list is duplicated on purpose — importing the service's `triggerStatusPolicy` here would
 * pull service-only imports into the renderer bundle — so `triggerStatusCopy.test.ts` asserts it
 * matches the policy and the i18n registry key for key. It went out of step once already: the
 * `manual-request` token was added to the policy and the copy, and every reader-triggered row
 * silently lost its line here.
 */
export const explainableTriggerReasonCodes: readonly string[] = Object.freeze(['significance-confirmed', 'significance-below-threshold', 'calendar-unavailable', 'provider-surprise-confirmed', 'interval-active', 'hour-budget-exhausted', 'day-budget-exhausted', 'module-day-budget-exhausted', 'global-day-budget-exhausted', 'schedule-reserve-exhausted', 'session-slot-asia', 'session-slot-europe', 'session-slot-us', 'invalid-significance-input', 'manual-request', 'signal-high-triggered', 'signal-medium-triggered', 'market-state-sharp-move', 'market-state-range-break', 'market-state-reading-flip', 'market-state-no-match', 'signal-freeze-unavailable', 'signal-batch-oversized', 'signal-freeze-job-failed', 'signal-freeze-job-failed-transient', 'signal-freeze-job-failed-permanent', 'signal-window-not-consecutive', 'signal-baseline-insufficient', 'signal-below-baseline', 'sentiment-story-strong', 'sentiment-rules-engine', 'sentiment-below-strength', 'sentiment-no-story-key', 'sentiment-stale', 'sentiment-before-enabled', 'sentiment-invalid-time', 'sentiment-no-judgment'])

function sanitizeTriggerStatus(value: unknown): MarketAnalysisTriggerStatus | null {
  if (value === null || value === undefined) return null
  // `slotOpenAt`/`slotDelayed` are optional: a newer renderer must keep working against a main
  // process that predates the session slots.
  if (!isExactRecordWithOptionals(value, ['triggerKey', 'reasonCode', 'decidedAt'], ['slotOpenAt', 'slotDelayed'])) return null
  const status = value as { triggerKey: unknown; reasonCode: unknown; decidedAt: unknown; slotOpenAt?: unknown; slotDelayed?: unknown }
  if (!isText(status.triggerKey) || !isText(status.reasonCode) || !isCanonicalTime(status.decidedAt)) return null
  // Unknown codes are dropped here too: the panel must never print a raw token.
  if (!explainableTriggerReasonCodes.includes(status.reasonCode)) return null
  const slotOpenAt = typeof status.slotOpenAt === 'string' && isCanonicalTime(status.slotOpenAt) ? status.slotOpenAt : undefined
  return {
    triggerKey: status.triggerKey, reasonCode: status.reasonCode, decidedAt: status.decidedAt,
    ...(slotOpenAt ? { slotOpenAt, slotDelayed: status.slotDelayed === true } : {}),
    ...(sanitizeSignalBasis((status as Record<string, unknown>).signalBasis) === undefined
      ? {}
      : { signalBasis: sanitizeSignalBasis((status as Record<string, unknown>).signalBasis) })
  }
}

function sanitizeEntry(value: unknown): MarketAnalysisTimelineEntry | undefined {
  // 行的键表只有一份（与服务侧行投影配对）；`triggerStatus` 等都是可选的：旧主进程不带只影响那一行。
  if (!isExactRecordWithOptionals(value, marketAnalysisTimelineEntryFields.required, marketAnalysisTimelineEntryFields.optional) ||
    !isText(value.id) || !isText(value.eventGroupId) || (value.analysisRunId !== null && !isText(value.analysisRunId)) ||
    !['event', 'analysis', 'review', 'prediction-update', 'system'].includes(value.kind as string) ||
    !['published', 'stale', 'superseded', 'running', 'failed'].includes(value.status as string) || !isCanonicalTime(value.occurredAt) ||
    (value.summaryRef !== null && !isText(value.summaryRef)) || !titleIsReadable(value.status as string, value.safeTitle) ||
    (value.safeExcerpt !== null && !isText(value.safeExcerpt)) || typeof value.version !== 'number' || !Number.isSafeInteger(value.version) || value.version < 1) return undefined
  const optional = value as { groupType?: unknown; groupSubject?: unknown; runKey?: unknown; failureCode?: unknown; authorRoleKey?: unknown }
  const { moduleId: rawModuleId, triggerKey: rawTriggerKey, ...base } = value as Record<string, unknown> // 三态键单独拆：`null` 要原样留住
  const moduleId = rawModuleId === null ? null : isText(rawModuleId) ? rawModuleId as MarketAnalysisTimelineEntry['moduleId'] : undefined
  const triggerKey = isText(rawTriggerKey) ? rawTriggerKey : undefined
  return {
    ...(base as MarketAnalysisTimelineEntry),
    ...(sanitizeNarrativeSections((value as { narrativeSections?: unknown }).narrativeSections)),
    ...(sanitizeConfidence((value as { narrativeConfidence?: unknown }).narrativeConfidence)), // 空/脏值当没带
    ...(sanitizeSignalBasis((value as { triggerBasis?: unknown }).triggerBasis) ?? {}), // 触发依据：脏值当没带
    direction: sanitizeDirectionKey((value as { direction?: unknown }).direction) ?? null,
    triggerStatus: sanitizeTriggerStatus((value as { triggerStatus?: unknown }).triggerStatus),
    // Both are optional against an older main process, and a non-text value is dropped rather than
    // rendered: the panel prints these strings directly.
    groupType: isText(optional.groupType) ? optional.groupType : null,
    groupSubject: isText(optional.groupSubject) ? optional.groupSubject : null,
    // 运行词与失败码：`runKey` 老主进程没有就整字段不出现（界面按 `analysisRunId ?? id` 退）；
    // `failureCode` 同理——没发就不出现，发了但不是文本按「没有」处理。宁可少一个键，
    // 也不把一个来路不明的串印到读者面前；老载荷的形状也因此逐字节不变。
    ...(isText(optional.runKey) ? { runKey: optional.runKey } : {}),
    ...(optional.failureCode === undefined ? {} : { failureCode: isText(optional.failureCode) ? optional.failureCode : null }),
    // 谁写的：三态与失败码同一套——没带就整字段不出现；null 原样留住；脏值当没带。
    ...(optional.authorRoleKey === undefined ? {} : { authorRoleKey: isText(optional.authorRoleKey) ? optional.authorRoleKey : null }),
    ...(moduleId === undefined ? {} : { moduleId }),
    ...(triggerKey === undefined ? {} : { triggerKey })
  }
}

/**
 * 标题可读性：发布行必须有标题（`safeTitle` 是读者看的那一行字）；**`running` / `failed` 行
 * 没有摘要，服务侧按约定给空串**，此时标题由状态词承担（「正在解析」/「解析失败」走文案键）。
 * 只给这两档开这个口子，其余状态多一个空标题就整条丢掉——那是坏数据，不是无标题。
 */
function titleIsReadable(status: string, title: unknown): boolean {
  if (status === 'running' || status === 'failed') return title === '' || isText(title)
  return isText(title)
}

export function sanitizeDetail(entry: MarketAnalysisTimelineEntry, run: unknown, summary: unknown, predictions: unknown): { state: 'available'; detail: MarketAnalysisRunDetail } | undefined {
  const safeRun = sanitizeRun(run)
  if (!safeRun || safeRun.id !== entry.analysisRunId || safeRun.eventGroupId !== entry.eventGroupId) return undefined
  // 失败行没有摘要（`summaryRef` 为空）：详情只剩运行这一半。这一档要认得出来，
  // 否则失败行永远打不开——读者看到失败，却没有任何入口问「为什么」。
  if (entry.summaryRef === null || entry.summaryRef === undefined) {
    const safePredictions = sanitizePredictions(predictions ?? [])
    if (!safePredictions) return undefined
    return { state: 'available', detail: { run: safeRun, summary: null, predictions: [] } }
  }
  const safeSummary = sanitizeSummary(summary)
  const safePredictions = sanitizePredictions(predictions)
  if (!safeSummary || !safePredictions || safeSummary.id !== entry.summaryRef) return undefined
  return { state: 'available', detail: { run: safeRun, summary: safeSummary, predictions: safePredictions } }
}

function sanitizeRun(value: unknown): MarketAnalysisTimelineDetail['run'] | undefined {
  // 键表只有一份（`marketAnalysisRunViewFields`），与自动会话卡片那一路共用；谁也不再抄第二份。
  if (!isExactRecordWithOptionals(value, marketAnalysisRunViewFields.required, marketAnalysisRunViewFields.optional)) return undefined
  // `change` is optional: the renderer can be newer than the service that answers
  // the IPC, and an absent optional field must not fail the whole detail.
  const change = sanitizeChangeView(value.change)
  if (!isText(value.id) || !isText(value.eventGroupId) || !['initial', 'review', 'correction'].includes(value.analysisPhase as string) ||
    !['queued', 'running', 'succeeded', 'invalid-output', 'failed', 'cancelled', 'stale', 'superseded'].includes(value.status as string) ||
    change === false ||
    !isCanonicalTime(value.asOf) || !isCanonicalTime(value.dataCutoff) || typeof value.evidenceCount !== 'number' || !Number.isSafeInteger(value.evidenceCount) || value.evidenceCount < 0) return undefined
  // 脏值不认、也不连累整张详情：不是文本就当它没带（与 `proseLanguage` 同一条规矩）。
  const triggerEvidence = sanitizeTriggerEvidence(value.triggerEvidence)
  const dataSources = sanitizeDataSources(value.dataSources)
  // `failureDetailCode` 同理：不是文本就当它没带（这一屏说「没有记录」），不连累整条详情。
  const failureDetailCode = typeof value.failureDetailCode === 'string' && value.failureDetailCode.length > 0
    ? value.failureDetailCode : undefined
  // 徽记来源：与时间轴行同一份三态。脏值当「没带」，`null` 原样留住。
  const moduleId = value.moduleId === null
    ? null
    : typeof value.moduleId === 'string' && value.moduleId.length > 0 ? value.moduleId as NonNullable<MarketAnalysisTimelineDetail['run']['moduleId']> : undefined
  return { id: value.id, eventGroupId: value.eventGroupId, analysisPhase: value.analysisPhase as MarketAnalysisTimelineDetail['run']['analysisPhase'], status: value.status as MarketAnalysisTimelineDetail['run']['status'], asOf: value.asOf, dataCutoff: value.dataCutoff, evidenceCount: value.evidenceCount, change: change ?? null, ...(triggerEvidence === undefined ? {} : { triggerEvidence }), ...(dataSources === undefined ? {} : { dataSources }), ...(failureDetailCode === undefined ? {} : { failureDetailCode }), ...(typeof value.triggerKey === 'string' && value.triggerKey.length > 0 ? { triggerKey: value.triggerKey } : {}), ...(typeof value.initialRunCompletedAt === 'string' && isCanonicalTime(value.initialRunCompletedAt) ? { initialRunCompletedAt: value.initialRunCompletedAt } : {}), ...(moduleId === undefined ? {} : { moduleId }) }
}

export function sanitizeSummary(value: unknown): MarketAnalysisTimelineDetail['summary'] | undefined {
  // 白名单只从 `marketAnalysisSummaryWhitelist` 读（守卫用例与这里同一份）。可选键缺席一律不判错：
  // 两种契约世代的摘要都要能渲染，少一个可选字段不许把详情变成「读不到」。
  if (!isExactRecordWithOptionals(value, SUMMARY_REQUIRED_FIELDS, SUMMARY_OPTIONAL_FIELDS) ||
    (value.schemaVersion !== 1 && value.schemaVersion !== 2 && value.schemaVersion !== 3) ||
    !isText(value.id) || typeof value.version !== 'number' || !Number.isSafeInteger(value.version) || value.version < 1 ||
    !isCanonicalTime(value.createdAt)) return undefined
  // Caveats are rendered, so an over-long list is truncated; the evidence references are only
  // counted (never sent on), so they are read whole and the audit count stays exact.
  const dataCaveats = readStringList(value.dataCaveats, MAX_MODEL_LIST_ITEMS)
  const evidenceRefs = readReferenceList(value.evidenceRefs)
  if (!dataCaveats || !evidenceRefs) return undefined
  const conclusion = sanitizeConclusion((value as { conclusion?: unknown }).conclusion)
  if (conclusion === false) return undefined
  const eventAssessment = typeof value.eventAssessment === 'string' ? value.eventAssessment : undefined
  if (!conclusion && !eventAssessment) return undefined
  // 每段的键表读 `marketAnalysisSectionFields`（与写入侧同一份），不再各抄一行。
  const knownFacts = sanitizeStatementClaims(
    value.knownFacts,
    marketAnalysisSectionFields.knownFacts.required,
    marketAnalysisSectionFields.knownFacts.optional
  )
  const transmissionHypotheses = sanitizeStatementClaims(
    value.transmissionHypotheses,
    marketAnalysisSectionFields.transmissionHypotheses.required,
    marketAnalysisSectionFields.transmissionHypotheses.optional
  )
  const marketReaction = sanitizeStatementClaims(
    value.marketReaction,
    marketAnalysisSectionFields.marketReaction.required,
    marketAnalysisSectionFields.marketReaction.optional
  )
  const supportingEvidence = sanitizeStatementClaims(
    value.supportingEvidence,
    marketAnalysisSectionFields.supportingEvidence.required,
    marketAnalysisSectionFields.supportingEvidence.optional
  )
  const counterEvidence = sanitizeStatementClaims(
    value.counterEvidence,
    marketAnalysisSectionFields.counterEvidence.required,
    marketAnalysisSectionFields.counterEvidence.optional
  )
  // 催化剂允许带**可选** `calendarEventKey`：写入侧在「这条催化剂指向日历上某一场」时会写它。
  // 键表读 `marketAnalysisSectionFields`——与写入侧同一份，谁也不再抄第二份。渲染侧不显示这个键，
  // 但必须认得：曾用精确键集，一个真实摘要就因为多这一个键被判死，整张「最新 AI 结论」变成
  // 「读取失败」（2026-11-30 真库复现）。
  const nextCatalysts = sanitizeStatementClaims(
    value.nextCatalysts,
    marketAnalysisSectionFields.nextCatalysts.required,
    marketAnalysisSectionFields.nextCatalysts.optional
  )
  const directions = sanitizeDirections((value as { directions?: unknown }).directions)
  // 情景：模型被要求写「什么情况下我错了」，这一段就是那条口径落到界面上的地方。读不出条目形状
  // 就整段不出现（旧摘要/坏数据），不许因此把整份详情判成不可读。
  const scenarios = sanitizeScenarios((value as { scenarios?: unknown }).scenarios)
  if (!knownFacts || !transmissionHypotheses || !marketReaction || !supportingEvidence || !counterEvidence || !nextCatalysts ||
    directions === false || scenarios === false) return undefined
  // `proseLanguage` 只认这两种；旧记录没有它、脏值也不认（不标注），但都不影响详情可用。
  const proseLanguage = value.proseLanguage === 'zh-CN' || value.proseLanguage === 'en-US' ? value.proseLanguage : undefined
  // 盘口四段与两段动作（2026-12-06）：形状坏就整块不出现（退回六块），不因此把详情判成读不到。
  const session = readSessionExtras(value as Record<string, unknown>)
  return {
    id: value.id,
    version: value.version,
    ...(eventAssessment ? { eventAssessment } : {}),
    ...(conclusion ? { conclusion } : {}),
    ...(proseLanguage ? { proseLanguage } : {}),
    ...session,
    knownFacts,
    transmissionHypotheses,
    marketReaction,
    supportingEvidence,
    counterEvidence,
    nextCatalysts,
    ...(directions ? { directions } : {}),
    ...(scenarios ? { scenarios } : {}),
    evidenceCount: evidenceRefs.length,
    dataCaveats,
    createdAt: value.createdAt
  }
}

function sanitizeConclusion(value: unknown): AnalysisConclusion | undefined | false {
  if (value === undefined || value === null) return undefined
  // 结论的键分两组（`marketAnalysisConclusionFields`）：`writtenKeys` 是新输出必须写的；
  // `readOnlyHistoricalKeys` 是旧摘要里还在、这里必须认得、但新输出不许写的（`newsImpact`，
  // R37 加、R39 C 从市场线契约移除）。渲染侧认两组并集——少认一个历史键，旧摘要就整份不可读。
  if (!isExactRecordWithOptionals(
    value,
    marketAnalysisConclusionFields.writtenKeys,
    marketAnalysisConclusionFields.readOnlyHistoricalKeys
  )) return false
  const direction = sanitizeDirectionKey(value.direction)
  if (!direction || !isText(value.summary) || !isText(value.change) || !isText(value.causalChain) ||
    !(value.macro === null || isText(value.macro)) || !(value.evidenceStrength === null || isText(value.evidenceStrength))) return false
  const conditions = readStringList(value.conditions, MAX_MODEL_LIST_ITEMS)
  const dataGaps = readStringList(value.dataGaps, MAX_MODEL_LIST_ITEMS)
  if (!conditions || !dataGaps) return false
  return {
    direction,
    summary: value.summary,
    change: value.change,
    causalChain: value.causalChain,
    conditions,
    macro: value.macro as string | null,
    evidenceStrength: value.evidenceStrength as string | null,
    dataGaps
  }
}

function sanitizeDirectionKey(value: unknown): AnalysisConclusionDirection | undefined {
  return value === 'bullish' || value === 'bearish' || value === 'range' || value === 'undecided' || value === 'mixed'
    ? value
    : undefined
}

/**
 * The operation directions, or `false` when the payload is malformed.
 *
 * `undefined` means "this summary predates the field": the block is simply not rendered. Direction
 * terms are passed through as text rather than filtered here — the panel colours a term it knows and
 * shows the rest plainly, and the validator upstream already restricts them to the five.
 */
/**
 * 触发依据过白名单：只留字符串规则 id 与数字读数。形状不对就整段丢掉（界面退回「没记录」）——
 * 半份依据比没有依据更坏：读者会以为看见的就是当时判定用的全部数字。
 */
/** 数据来源行：只留「非空 id + 非空名字」的项；一项都不剩就整段丢掉（界面即整行不渲染）。 */
function sanitizeDataSources(value: unknown): NonNullable<MarketAnalysisTimelineDetail['run']['dataSources']> | undefined {
  if (!Array.isArray(value)) return undefined
  const seen = new Map<string, { label: string; registered: boolean }>()
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as { sourceId?: unknown; label?: unknown; registered?: unknown }
    const sourceId = typeof record.sourceId === 'string' ? record.sourceId.trim() : ''
    const label = typeof record.label === 'string' ? record.label.trim() : ''
    if (sourceId.length === 0 || label.length === 0 || seen.has(sourceId)) continue
    // `registered` 缺省按「没登记」处理：老记录没有这个键，界面就标出来，而不是默认它登记过。
    seen.set(sourceId, { label, registered: record.registered === true })
  }
  return seen.size === 0
    ? undefined
    : [...seen].map(([sourceId, value]) => ({ sourceId, ...value }))
}

function sanitizeTriggerEvidence(value: unknown): NonNullable<MarketAnalysisTimelineDetail['run']['triggerEvidence']> | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as { ruleId?: unknown; values?: unknown }
  const values: Record<string, number> = {}
  if (typeof record.values === 'object' && record.values !== null) {
    for (const [key, entry] of Object.entries(record.values as Record<string, unknown>)) {
      if (typeof entry === 'number' && Number.isFinite(entry)) values[key] = entry
    }
  }
  const ruleId = typeof record.ruleId === 'string' && record.ruleId.length > 0 ? record.ruleId : undefined
  if (ruleId === undefined && Object.keys(values).length === 0) return undefined
  return { ...(ruleId === undefined ? {} : { ruleId }), values }
}

function sanitizeDirections(value: unknown): NonNullable<MarketAnalysisTimelineDetail['summary']['directions']> | undefined | false {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value)) return false
  const fields = marketAnalysisSectionFields.directions
  const directions = value.map(entry => {
    // `evidenceRefIds` is part of the stored shape even though the block does not print it: an
    // exact-key check that omitted it would reject every real payload and blank the whole detail.
    // 键表与写入侧同一份（`marketAnalysisSectionFields`），不在这里抄第二份。
    if (!isExactRecordWithOptionals(entry, fields.required, fields.optional) ||
      !isText(entry.horizon) || !isText(entry.direction) || !isText(entry.rationale) || !isText(entry.confidence) ||
      !readReferenceList(entry.evidenceRefIds)) return undefined
    return { horizon: entry.horizon, direction: entry.direction, rationale: entry.rationale, confidence: entry.confidence }
  })
  return directions.every(Boolean)
    ? (directions as NonNullable<MarketAnalysisTimelineDetail['summary']['directions']>).slice(0, MAX_RENDERED_ROWS)
    : false
}

/**
 * 情景条目：这一段一直是摘要的必填段，但读侧从来没读过它——模型被要求写「什么情况下我错了」，
 * 界面上一个字都没有。
 *
 * 键集读 `marketAnalysisSectionFields.scenarios`（与写入侧同一份）。失效条件两种记录都认：
 * 新记录是引用快照事实或时刻的结构（只取那句话，不给渲染端看 factId），旧记录本身就是一句话。
 * 整段读不出形状时返回 `false` 只丢这一块（不是把整份详情判死）。
 */
function sanitizeScenarios(value: unknown): MarketAnalysisTimelineDetail['summary']['scenarios'] | undefined | false {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value)) return false
  const fields = marketAnalysisSectionFields.scenarios
  const rows = value.slice(0, MAX_RENDERED_ROWS).map((entry) => {
    if (!isExactRecordWithOptionals(entry, fields.required, fields.optional)) return undefined
    const row = entry as { asset?: unknown; horizon?: unknown; baseCase?: unknown; conditions?: unknown; invalidation?: unknown }
    if ((row.asset !== 'BTC' && row.asset !== 'ETH') || !isText(row.horizon) || !isText(row.baseCase)) return undefined
    const conditions = readStringList(row.conditions, MAX_MODEL_LIST_ITEMS)
    const invalidation = invalidationStatementOf(row.invalidation)
    if (!conditions || invalidation === undefined) return undefined
    return { asset: row.asset, horizon: row.horizon, baseCase: row.baseCase, conditions, invalidation }
  })
  if (rows.some((row) => !row)) return false
  // 空列表与缺席同义：没有情景就不出这一小节（`count` 也据实为 0）。
  return rows.length === 0 ? undefined : rows as NonNullable<MarketAnalysisTimelineDetail['summary']['scenarios']>
}

/** 失效条件的那句话：结构记录取 `statement`，旧记录本身就是一句话。 */
function invalidationStatementOf(value: unknown): string | undefined {
  if (isText(value)) return value
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const statement = (value as { statement?: unknown }).statement
    if (isText(statement)) return statement
  }
  return undefined
}

/**
 * A list of claims, however long it is.
 *
 * The cap is a rendering bound, not a validity rule: a model that cites fifty-four facts published a
 * perfectly valid conclusion, and rejecting it because the list is long blanked the whole detail —
 * the reader saw "详情暂不可用" for the newest, richest analysis in the store. Over-long lists are
 * truncated; only a malformed item fails.
 */
function sanitizeStatementClaims(value: unknown, fields: readonly string[], optional: readonly string[] = []): readonly Readonly<{ statement: string }>[] | undefined {
  if (!Array.isArray(value)) return undefined
  const claims = value.map(item => {
    if (!isExactRecordWithOptionals(item, fields, optional) || !isText(item.statement)) return undefined
    // 可选字段只用来「认得」，不往视图里带：这一屏不渲染它们，多带一份只是多一处会漂的形状。
    return { statement: item.statement }
  })
  return claims.some(item => !item) ? undefined : (claims as readonly Readonly<{ statement: string }>[]).slice(0, MAX_RENDERED_ROWS)
}

function sanitizePredictions(value: unknown): MarketAnalysisTimelineDetail['predictions'] | undefined {
  if (!Array.isArray(value)) return undefined
  const predictions = value.map((item) => {
    // 键表与服务端投影同一份（`contracts/marketAnalysisPredictionViewFields`）：这边少认一个键，
    // 整条详情就判不可读；服务端多给一个键同理。两处不再各抄一行。
    const fields = marketAnalysisPredictionViewFields
    if (!isExactRecord(item, fields) || !isText(item.id) || !['BTC', 'ETH'].includes(item.asset as string) || !isText(item.baseCase) ||
      !isText(item.invalidation) || !['pending', 'confirmed', 'partially-confirmed', 'invalidated', 'expired', 'insufficient-data'].includes(item.status as string) || !isCanonicalTime(item.verificationDueAt)) return undefined
    const conditions = readStringList(item.conditions, MAX_MODEL_LIST_ITEMS)
    if (!conditions) return undefined
    return { id: item.id, asset: item.asset as 'BTC' | 'ETH', baseCase: item.baseCase, conditions, invalidation: item.invalidation, status: item.status as MarketAnalysisTimelineDetail['predictions'][number]['status'], verificationDueAt: item.verificationDueAt }
  })
  return predictions.some((item) => !item) ? undefined : (predictions as MarketAnalysisTimelineDetail['predictions']).slice(0, MAX_RENDERED_ROWS)
}

/**
 * Validates the structured change view.
 *
 * Returns `undefined` when the field is absent (accepted: the service may be older),
 * `false` when it is present but malformed, and the view when it is valid. A plain
 * string is accepted as the legacy compact encoding so an older service still works.
 */
function sanitizeChangeView(value: unknown): MarketAnalysisChangeView | null | undefined | false {
  if (value === undefined || value === null) return value
  if (isText(value)) return { summary: value, facts: [], missingDomainsAdded: [], missingDomainsRemoved: [], caveatsAdded: 0, caveatsRemoved: 0, evidenceRefsAdded: 0, evidenceRefsRemoved: 0 }
  // 键表与服务端投影同一份（`marketAnalysisChangeViewFields`）：这一段两侧各抄一份时，服务端给
  // 变更条目多一个键、这边判定不合形状，整条详情就读不出（与 predictions 同形状）。
  if (!isExactRecordWithOptionals(
    value,
    marketAnalysisChangeViewFields.viewWrittenKeys,
    marketAnalysisChangeViewFields.viewToleratedKeys
  )) return false
  if (!Array.isArray(value.facts) || value.facts.length > MAX_CHANGE_FACTS) return false
  if (!isTextArray(value.missingDomainsAdded) || !isTextArray(value.missingDomainsRemoved)) return false
  for (const count of [value.caveatsAdded, value.caveatsRemoved, value.evidenceRefsAdded, value.evidenceRefsRemoved]) {
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) return false
  }
  const facts = value.facts.map(sanitizeChangeFact)
  if (facts.some(fact => !fact)) return false
  return {
    ...(isText(value.summary) ? { summary: value.summary } : {}),
    facts: facts as MarketAnalysisChangeView['facts'],
    missingDomainsAdded: value.missingDomainsAdded,
    missingDomainsRemoved: value.missingDomainsRemoved,
    caveatsAdded: value.caveatsAdded as number,
    caveatsRemoved: value.caveatsRemoved as number,
    evidenceRefsAdded: value.evidenceRefsAdded as number,
    evidenceRefsRemoved: value.evidenceRefsRemoved as number
  }
}

function sanitizeChangeFact(value: unknown): MarketAnalysisChangeView['facts'][number] | undefined {
  // An added fact has no previous value and a removed fact has no current value, so
  // both keys are optional on the wire. The service always sends them, but rejecting
  // a payload that omits one would turn the whole detail into "unavailable".
  // 必填键由契约表算：服务端一定写、且不能靠缺席表达的那些；前值/现值本就可能缺席，
  // `subjectLabel` 服务端今天不发但这边认得（只读容忍）。
  const required = marketAnalysisChangeFactRequiredKeys
  const optional = [...marketAnalysisChangeViewFields.factOptionalOnTheWire, ...marketAnalysisChangeViewFields.factToleratedKeys]
  if (!isExactRecordWithOptionals(value, required, optional)) return undefined
  if (!isText(value.domain) || (value.subject !== null && !isText(value.subject)) || !isText(value.metric) ||
    (value.unit !== null && !isText(value.unit)) || !['added', 'removed', 'changed'].includes(value.kind as string)) return undefined
  if (value.subjectLabel !== undefined && value.subjectLabel !== null && !isText(value.subjectLabel)) return undefined
  if (value.previousValue !== undefined && !isNullableScalar(value.previousValue)) return undefined
  if (value.value !== undefined && !isNullableScalar(value.value)) return undefined
  return {
    domain: value.domain,
    subject: value.subject as string | null,
    // Passed through, never invented: the name a reader sees must be the one main resolved, and an
    // older snapshot's absence has to stay an absence so the formatter falls back.
    ...(isText(value.subjectLabel) ? { subjectLabel: value.subjectLabel } : {}),
    metric: value.metric,
    unit: value.unit as string | null,
    kind: value.kind as 'added' | 'removed' | 'changed',
    previousValue: (value.previousValue ?? null) as string | number | null,
    value: (value.value ?? null) as string | number | null
  }
}
