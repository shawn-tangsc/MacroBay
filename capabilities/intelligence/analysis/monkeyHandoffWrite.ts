import {
  MONKEY_HANDOFF_INSTRUMENT_POOL,
  type EventHandoffWrite,
  type LeadHandoffWrite,
  type MonkeyHandoffConfirmation,
  type MonkeyHandoffDecision,
  type MonkeyHandoffInstrument,
  type MonkeyHandoffReasonCode,
  type MonkeyHandoffRecord,
  type MonkeyHandoffWriteRecord,
  type MonkeyHandoffTier,
  type MonkeyHandoffType
} from '../contracts/monkeyHandoff'
import type { NewsSentimentEventKind } from '../schema/newsSentiment'
import {
  isNewsHandoffCandidate,
  type NewsHandoffAnswer,
  type NewsHandoffType
} from './newsHandoffQuestion'

/**
 * 申猴新闻 → 辰龙 `event` 交接的确定性写侧（A6–A9，2026-12-24）。
 *
 * 分工：申猴（模型）只答交接题面（`NewsHandoffAnswer`：type / subject+fact / confirmation /
 * 池内标的 / gaps）；**代码**在这里补时间戳、`handoffId`（= storyKey，缺省 `item:<itemId>`）、
 * 量级档、门槛三态与理由码。模型不写决定、不写键、不写时间。
 *
 * 红线：
 * - `rumor` 永远不是 `handoff`（→ `pending`）；
 * - 量级与敏感度都不到 high → `not-handoff:low-impact`；
 * - 没有 `event_kind` 不进候选（不猜、不写记录）；有 `event_kind` 但不是候选 → `not-handoff:not-breaking`；
 * - 池外标的只进 `gaps`，不进 `affectedInstruments`；
 * - 同一 `handoffId` 只一条活动记录（store upsert）；已 `handoff` 的记录后续更新不降级、不新建。
 */

/** 交接时效：从 `confirmedAt`（首次达 official/multi-source）起算 24 小时（对齐辰龙「最近 24 小时突发」）。 */
export const MONKEY_HANDOFF_STALE_AFTER_MS = 24 * 60 * 60 * 1000

/** 量级档（产品口径 2026-12-24）：high = score ≥ 24（展示 7–10）、medium = 8–23、low = < 8。 */
export function monkeyHandoffMagnitudeTier(score: number | undefined): MonkeyHandoffTier {
  if (typeof score !== 'number' || !Number.isFinite(score)) return 'low'
  if (score >= 24) return 'high'
  if (score >= 8) return 'medium'
  return 'low'
}

export type NewsHandoffWriteInput = Readonly<{
  itemId: string
  /** 第一问判出的 13 类；缺席 = 没有类（不猜、不写记录）。 */
  eventKind?: NewsSentimentEventKind
  /** 交接题面解析结果；非候选时为 undefined。 */
  answer?: NewsHandoffAnswer
  title: string
  /** 第一问清单总分（0–39），决定 magnitude 档。 */
  score?: number
  /** 第一问的 sensitivity（high/medium/low）。 */
  sensitivity?: 'high' | 'medium' | 'low'
  /** 第一问判读的事实句第一句（摘要用）；缺省不写 interpretationSummary。 */
  interpretationSummary?: string
  publishedAt?: string
  dataCutoff: string
  sourceId?: string
  sourceName?: string
  sourceUrl?: string
  /** 判读时已知的归并键；缺省由写者从评分库补（仍缺则 `item:<itemId>`）。 */
  storyKey?: string
  /** 未确认新闻 lead 的 reason：本轮已产出的 market 句（空串不写，按事实/主体/标题回落）。 */
  leadReason?: string
  /** 经候选校验的丑牛 releaseKey（跨源同题，2026-12-24 晚定）；非法/空 → 留空不写。 */
  relatedReleaseKey?: string
}>

export type NewsHandoffBuildInput = NewsHandoffWriteInput & Readonly<{
  now: string
  /** 写者现取的已有同 `handoffId` 记录（用于确认时刻 / 不降级 / 过期判断）。 */
  existing?: MonkeyHandoffRecord
}>

const TYPE_FALLBACK: MonkeyHandoffType = 'other'

function instrumentsOf(symbols: readonly string[]): readonly MonkeyHandoffInstrument[] {
  const out: MonkeyHandoffInstrument[] = []
  for (const raw of symbols) {
    const symbol = raw.trim().toUpperCase()
    if (symbol.length === 0) continue
    const entry = MONKEY_HANDOFF_INSTRUMENT_POOL.find(candidate => candidate.symbol === symbol)
    if (entry !== undefined && !out.some(existing => existing.symbol === entry.symbol)) out.push(entry)
  }
  return Object.freeze(out)
}

function isoOrUndefined(value: string | undefined): string | undefined {
  if (value === undefined || !Number.isFinite(Date.parse(value))) return undefined
  return new Date(value).toISOString()
}

function summaryOf(text: string | undefined): string | undefined {
  const trimmed = text?.trim() ?? ''
  if (trimmed.length === 0) return undefined
  return trimmed.startsWith('申猴判读：') ? trimmed : `申猴判读：${trimmed}`
}

function firstSeenAtOf(input: NewsHandoffWriteInput, nowIso: string): string {
  return isoOrUndefined(input.publishedAt) ?? (isoOrUndefined(input.dataCutoff) ?? nowIso)
}

function evidenceText(value: string | undefined): string | undefined {
  const trimmed = value?.trim() ?? ''
  return trimmed.length === 0 ? undefined : trimmed
}

function leadReasonOf(input: NewsHandoffBuildInput, answer: NewsHandoffAnswer, title: string): string {
  for (const candidate of [input.leadReason, answer.fact, answer.subject, title]) {
    const trimmed = candidate?.trim() ?? ''
    if (trimmed.length > 0) return trimmed
  }
  return title
}

/**
 * 未确认新闻 lead 的判定（#13/#30，2026-12-27；与 event 共用同一份 high 门槛）。
 *
 * 全部成立才产 lead：候选类（5 类）、合法 answer、confirmation='rumor'、fact 或 subject 非空、
 * 量级 high 或 sensitivity high、从 firstSeenAt 起未过 24h。不新增模型调用、不重算分。
 * `eventKind` 缺失/非候选、官方/多源、低影响、无证据、过 24h → 不产 lead（不猜）。
 */
export function isNewsLeadCandidate(input: NewsHandoffBuildInput): boolean {
  if (!isNewsHandoffCandidate(input.eventKind)) return false
  const answer = input.answer
  if (answer === undefined) return false
  if (answer.confirmation !== 'rumor') return false
  if (evidenceText(answer.fact) === undefined && evidenceText(answer.subject) === undefined) return false
  if (monkeyHandoffMagnitudeTier(input.score) !== 'high' && (input.sensitivity ?? 'low') !== 'high') return false
  const nowIso = isoOrUndefined(input.now) ?? input.now
  const firstSeenMs = Date.parse(firstSeenAtOf(input, nowIso))
  const nowMs = Date.parse(nowIso)
  if (Number.isFinite(firstSeenMs) && Number.isFinite(nowMs) && nowMs - firstSeenMs > MONKEY_HANDOFF_STALE_AFTER_MS) {
    return false
  }
  return true
}

/** 未确认新闻 → 辰龙 `lead` 写入（字段按架构设计 §1；不带任何 event 专属字段）。 */
export function buildNewsLeadWrite(input: NewsHandoffBuildInput): LeadHandoffWrite | undefined {
  if (!isNewsLeadCandidate(input)) return undefined
  const answer = input.answer
  if (answer === undefined) return undefined
  const nowIso = isoOrUndefined(input.now) ?? input.now
  const firstSeenAt = firstSeenAtOf(input, nowIso)
  const dataCutoff = isoOrUndefined(input.dataCutoff) ?? nowIso
  const handoffId = input.storyKey?.trim() ? input.storyKey.trim() : `item:${input.itemId}`
  const title = input.title.trim().length > 0 ? input.title : input.itemId
  const subject = evidenceText(answer.subject)
  const fact = evidenceText(answer.fact)
  const publishedAt = isoOrUndefined(input.publishedAt)
  const sourceRef = Object.freeze({
    kind: 'news',
    itemId: input.itemId,
    ...(input.sourceId === undefined ? {} : { sourceId: input.sourceId }),
    ...(input.sourceName === undefined ? {} : { sourceName: input.sourceName }),
    ...(input.sourceUrl === undefined ? {} : { url: input.sourceUrl }),
    ...(publishedAt === undefined ? {} : { publishedAt })
  })
  return Object.freeze({
    handoffId,
    handoffKind: 'lead' as const,
    messageId: input.itemId,
    title,
    ...(subject === undefined ? {} : { subject }),
    sourceKind: 'news' as const,
    sourceRef,
    reason: leadReasonOf(input, answer, title),
    ...(fact === undefined ? {} : { fact }),
    firstSeenAt,
    dataCutoff,
    affectedInstruments: instrumentsOf(answer.affectedSymbols),
    gaps: answer.gaps
  })
}

/**
 * 写侧单点选择（架构设计 §2 生命周期表）：同一 eventKey 只一行，lead/event 是同一件事的阶段。
 * 已 handoff 的 event 永不降级；未交付的 event pending/not-handoff 可被合格 rumor 的 news lead 替换；
 * 已有 lead 仍 rumor 但不合格时不写（保留原 lead）；确认（official/multi-source）走 event 升级/退出。
 */
export function buildNewsHandoffWriteForStore(input: NewsHandoffBuildInput): MonkeyHandoffWriteRecord | undefined {
  const existing = input.existing
  if (existing?.handoffKind === 'event' && existing.handoffDecision === 'handoff') {
    return buildNewsHandoffWrite(input)
  }
  if (existing?.handoffKind === 'lead') {
    const confirmation = input.answer?.confirmation
    if (confirmation === 'official' || confirmation === 'multi-source') return buildNewsHandoffWrite(input)
    return buildNewsLeadWrite(input)
  }
  return buildNewsLeadWrite(input) ?? buildNewsHandoffWrite(input)
}

/**
 * 生成一条 `event` 交接写入（不含 store 管的 eventKey/revision/时间戳）。
 *
 * 返回 `undefined`：没有 `event_kind`（分类没答出来）——不进候选，也不写记录（不拿 `other` 猜）。
 */
export function buildNewsHandoffWrite(input: NewsHandoffBuildInput): EventHandoffWrite | undefined {
  if (input.eventKind === undefined) return undefined
  const candidate = isNewsHandoffCandidate(input.eventKind)
  const answer = candidate ? input.answer : undefined
  const magnitude = monkeyHandoffMagnitudeTier(input.score)
  const sensitivity: MonkeyHandoffTier = input.sensitivity ?? 'low'
  const firstSeenAt = isoOrUndefined(input.publishedAt) ?? (isoOrUndefined(input.dataCutoff) ?? input.now)
  const dataCutoff = isoOrUndefined(input.dataCutoff) ?? input.now
  const handoffId = input.storyKey?.trim() ? input.storyKey.trim() : `item:${input.itemId}`
  const existing = input.existing?.handoffKind === 'event' ? input.existing : undefined
  const existingHandoff = existing?.handoffDecision === 'handoff'

  const type: NewsHandoffType = answer?.type ?? TYPE_FALLBACK
  const confirmation: MonkeyHandoffConfirmation = answer?.confirmation ?? 'rumor'
  // 已交过的记录不因后续更新的低确认 / 低影响被降级：保留原确认状态与 handoff 决定。
  const effectiveConfirmation: MonkeyHandoffConfirmation = existingHandoff && existing !== undefined && confirmation === 'rumor'
    ? existing.confirmation
    : confirmation

  const outcome = decide({
    candidate,
    answer,
    confirmation,
    magnitude,
    sensitivity,
    nowIso: isoOrUndefined(input.now) ?? input.now,
    existingHandoff,
    existingConfirmedAt: existing?.confirmedAt ?? null
  })

  const affectedInstruments = instrumentsOf(answer?.affectedSymbols ?? [])
  const sourceName = input.sourceName?.trim() || input.sourceId?.trim() || 'news'
  const source: EventHandoffWrite['sources'] = [{
    name: sourceName,
    ...(input.sourceUrl === undefined ? {} : { url: input.sourceUrl }),
    ...(input.sourceId === undefined ? {} : { sourceId: input.sourceId }),
    ...(isoOrUndefined(input.publishedAt) === undefined ? {} : { publishedAt: isoOrUndefined(input.publishedAt)! })
  }]
  const interpretationSummary = summaryOf(input.interpretationSummary)
  const relatedReleaseKey = (() => {
    const raw = typeof input.relatedReleaseKey === 'string' ? input.relatedReleaseKey : answer?.relatedReleaseKey
    if (typeof raw !== 'string') return undefined
    const trimmed = raw.trim()
    return trimmed.length > 0 ? trimmed : undefined
  })()

  return Object.freeze({
    handoffId,
    handoffKind: 'event' as const,
    messageId: input.itemId,
    title: input.title.trim().length > 0 ? input.title : input.itemId,
    ...(answer?.subject === undefined || answer.subject.length === 0 ? {} : { subject: answer.subject }),
    ...(answer?.fact === undefined || answer.fact.length === 0 ? {} : { fact: answer.fact }),
    type,
    confirmation: effectiveConfirmation,
    confirmedAt: effectiveConfirmation === 'rumor' ? null : (existing?.confirmedAt ?? (isoOrUndefined(input.now) ?? input.now)),
    firstSeenAt,
    dataCutoff,
    magnitude,
    sensitivity,
    affectedInstruments,
    sources: source,
    gaps: answer?.gaps ?? [],
    ...(interpretationSummary === undefined ? {} : { interpretationSummary }),
    ...(relatedReleaseKey === undefined ? {} : { relatedReleaseKey }),
    handoffDecision: outcome.decision,
    ...(outcome.reasonCode === undefined ? {} : { reasonCode: outcome.reasonCode })
  })
}

function decide(input: Readonly<{
  candidate: boolean
  answer?: NewsHandoffAnswer
  confirmation: MonkeyHandoffConfirmation
  magnitude: MonkeyHandoffTier
  sensitivity: MonkeyHandoffTier
  existingHandoff: boolean
  existingConfirmedAt: string | null
  nowIso: string
}>): Readonly<{ decision: MonkeyHandoffDecision; reasonCode?: MonkeyHandoffReasonCode }> {
  // 已交过：后续更新只升级确认 / 追加来源 / 更新快照，不降级、不重复交。
  if (input.existingHandoff) return { decision: 'handoff' }
  if (!input.candidate) return { decision: 'not-handoff', reasonCode: 'not-breaking' }
  if (input.confirmation === 'rumor') return { decision: 'pending' }
  if (input.answer === undefined) return { decision: 'not-handoff', reasonCode: 'missing-evidence' }
  if ((input.answer.fact ?? '').trim().length === 0 && (input.answer.subject ?? '').trim().length === 0) {
    return { decision: 'not-handoff', reasonCode: 'missing-evidence' }
  }
  if (input.magnitude !== 'high' && input.sensitivity !== 'high') {
    return { decision: 'not-handoff', reasonCode: 'low-impact' }
  }
  // 时效从 `confirmedAt` 起算：首次确认（已有记录）用原时刻；首次达确认这次就是 now（0 岁，不过期）。
  const confirmedAtMs = Date.parse(input.existingConfirmedAt ?? input.nowIso)
  const nowMs = Date.parse(input.nowIso)
  if (Number.isFinite(confirmedAtMs) && Number.isFinite(nowMs) && nowMs - confirmedAtMs > MONKEY_HANDOFF_STALE_AFTER_MS) {
    return { decision: 'not-handoff', reasonCode: 'stale' }
  }
  return { decision: 'handoff' }
}
