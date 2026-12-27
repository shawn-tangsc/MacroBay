/**
 * §9.48.1/#110 候选有效期类别的唯一分类与硬上限表（初评 accept、旧池清理、picked 释放三处共用）。
 *
 * 顺序固定：released-actual（3h）→ 四家内部分析观点豁免（按各自窗口）→ policy-earnings（7d）→ standard（12h）。
 * 只判结构化类别、时间锚点与上限，不读正文内容、不按关键词判类型。
 */
import type { CandidatePool, CandidateTimelinessKind, CandidateValidityKind } from './candidate'
import { isInternalAnalysisGateCandidate } from '../candidates/candidatePriority'

export const HOUR_MS = 3_600_000
export const RELEASED_ACTUAL_WINDOW_MS = 3 * HOUR_MS
export const POLICY_EARNINGS_WINDOW_MS = 168 * HOUR_MS
export const STANDARD_VALIDITY_WINDOW_MS = 12 * HOUR_MS
/** §9.57 酉鸡内部分析观点（开盘定调/盘中复判）硬窗口 1 小时；覆盖旧约 8 小时，其它三家不套。 */
export const ROOSTER_SHORT_WINDOW_HOURS = 1
export const ROOSTER_SHORT_WINDOW_MS = ROOSTER_SHORT_WINDOW_HOURS * HOUR_MS

export const CANDIDATE_VALIDITY_CAP_HOURS: Readonly<Record<CandidateTimelinessKind, number>> = Object.freeze({
  'released-actual': 3,
  'policy-earnings': 168,
  standard: 12
})

export const CANDIDATE_VALIDITY_CAP_MS: Readonly<Record<CandidateTimelinessKind, number>> = Object.freeze({
  'released-actual': RELEASED_ACTUAL_WINDOW_MS,
  'policy-earnings': POLICY_EARNINGS_WINDOW_MS,
  standard: STANDARD_VALIDITY_WINDOW_MS
})

export const CANDIDATE_VALIDITY_POLICY_DECIDED_BY = 'validity-policy-reeval'
export const CANDIDATE_VALIDITY_POLICY_REASONS = Object.freeze({
  expired: 'validity-policy-expired',
  reeval: 'validity-policy-reeval'
} as const)

export type CandidateValidityPolicyIdentity = Readonly<{
  pool?: string | null
  providerId?: string | null
  sourceRef?: string | null
  timelinessKind?: unknown
  eventAt?: number | null
  sourcePublishedAt?: number | null
  /** 调用方常带上的当前时刻（分类不使用；保留在形状里便于透传）。 */
  nowMs?: number
}>

export type CandidateValidityPolicy = Readonly<{
  timelinessKind: CandidateTimelinessKind
  /** 四家内部分析观点：不套 12h/7d，按各自窗口，可保留 none。 */
  exempt: boolean
  capHours: number | null
  capMs: number | null
  /** 事件/来源发布时间（没有就是 undefined，由调用方决定是否以 now 兜底）。 */
  anchorAt?: number
}>

/** 解析 timelinessKind：缺省 standard；未知值返回 undefined。 */
export function parseCandidateTimelinessKind(value: unknown): CandidateTimelinessKind | undefined {
  if (value === undefined || value === null) return 'standard'
  if (value === 'released-actual' || value === 'policy-earnings' || value === 'standard') return value
  return undefined
}

/** 读出一条旧行/候选的类别（旧 null/未知按 standard，保持旧记录照常读）。 */
export function storedCandidateTimelinessKindOf(value: unknown): CandidateTimelinessKind {
  return value === 'released-actual' || value === 'policy-earnings' || value === 'standard'
    ? value
    : 'standard'
}

function finiteTime(value: number | null | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** §9.57 酉鸡内部分析观点身份（provider=zodiac-rooster 且 pool=view+分析来源前缀）；两档都算。 */
export function isRoosterInternalAnalysisOf(input: Readonly<{
  pool?: string | null
  providerId?: string | null
  sourceRef?: string | null
}>): boolean {
  return input.providerId === 'zodiac-rooster'
    && isInternalAnalysisGateCandidate({ pool: input.pool ?? null, providerId: input.providerId, sourceRef: input.sourceRef ?? null })
}

/**
 * §9.57 旧行/已存候选是否属于「酉鸡 1 小时短打」：provider=zodiac-rooster、内部分析来源、已存窗口 ≤1h。
 * 只看结构化字段与已存有效窗口，不读正文/关键词；旧酉鸡 >1h 不算（不回溯、不优先、不豁免衰减）。
 */
export function isRoosterShortWindowRow(row: Readonly<{
  provider_id?: unknown
  pool?: unknown
  source_ref?: unknown
  validity_kind?: unknown
  validity_hours?: unknown
  valid_until?: unknown
  event_at?: unknown
  source_published_at?: unknown
}>): boolean {
  if (row.provider_id !== 'zodiac-rooster') return false
  if (!isInternalAnalysisGateCandidate({
    pool: typeof row.pool === 'string' ? row.pool : null,
    providerId: row.provider_id,
    sourceRef: typeof row.source_ref === 'string' ? row.source_ref : null
  })) return false
  if (row.validity_kind === 'duration') {
    return typeof row.validity_hours === 'number'
      && Number.isFinite(row.validity_hours)
      && row.validity_hours > 0
      && row.validity_hours <= ROOSTER_SHORT_WINDOW_HOURS
  }
  if (row.validity_kind === 'until_next_release') {
    const anchor = finiteTime(row.event_at as number | null | undefined) ?? finiteTime(row.source_published_at as number | null | undefined)
    const validUntil = finiteTime(row.valid_until as number | null | undefined)
    return anchor !== undefined && validUntil !== undefined && validUntil > anchor && validUntil - anchor <= ROOSTER_SHORT_WINDOW_MS
  }
  return false
}

/** 唯一分类与上限：顺序固定，返回类别、是否豁免、上限与原始事件/来源锚点。 */
export function candidateValidityPolicyOf(input: CandidateValidityPolicyIdentity): CandidateValidityPolicy {
  const kind = storedCandidateTimelinessKindOf(input.timelinessKind)
  const anchorAt = finiteTime(input.eventAt) ?? finiteTime(input.sourcePublishedAt)
  if (kind === 'released-actual') {
    return Object.freeze({
      timelinessKind: kind,
      exempt: false,
      capHours: CANDIDATE_VALIDITY_CAP_HOURS[kind],
      capMs: CANDIDATE_VALIDITY_CAP_MS[kind],
      ...(anchorAt === undefined ? {} : { anchorAt })
    })
  }
  if (isInternalAnalysisGateCandidate({
    pool: input.pool ?? null,
    providerId: input.providerId ?? null,
    sourceRef: input.sourceRef ?? null
  })) {
    if (isRoosterInternalAnalysisOf({ pool: input.pool, providerId: input.providerId, sourceRef: input.sourceRef })) {
      return Object.freeze({
        timelinessKind: kind,
        exempt: false,
        capHours: ROOSTER_SHORT_WINDOW_HOURS,
        capMs: ROOSTER_SHORT_WINDOW_MS,
        ...(anchorAt === undefined ? {} : { anchorAt })
      })
    }
    return Object.freeze({
      timelinessKind: kind,
      exempt: true,
      capHours: null,
      capMs: null,
      ...(anchorAt === undefined ? {} : { anchorAt })
    })
  }
  return Object.freeze({
    timelinessKind: kind,
    exempt: false,
    capHours: CANDIDATE_VALIDITY_CAP_HOURS[kind],
    capMs: CANDIDATE_VALIDITY_CAP_MS[kind],
    ...(anchorAt === undefined ? {} : { anchorAt })
  })
}

export type CandidateValidityDecisionInput = CandidateValidityPolicyIdentity & Readonly<{
  timelinessAnchorAt?: number
  nowMs: number
  validityKind?: unknown
  validityHours?: unknown
  validUntil?: unknown
  timingUntil?: number
}>

export type CandidateValidityDecision =
  | Readonly<{
      ok: true
      timelinessKind: CandidateTimelinessKind
      validityKind: CandidateValidityKind
      validityHours?: number
      validUntil?: number
      timingUntil?: number
      capped: boolean
      exempt: boolean
    }>
  | Readonly<{ ok: false; reason: 'invalid-shape'; detail: string }>
  | Readonly<{ ok: false; reason: 'timeliness-expired'; detail: string }>

function invalid(detail: string): CandidateValidityDecision {
  return Object.freeze({ ok: false, reason: 'invalid-shape', detail })
}

function expired(detail: string): CandidateValidityDecision {
  return Object.freeze({ ok: false, reason: 'timeliness-expired', detail })
}

/**
 * accept 的有效期唯一裁定（硬截断；不改分数/内容）：
 * - released-actual：公布/事件锚点必填；公布+3h 到期；同现有规则压 timingUntil。
 * - 内部分析观点：豁免上限，保留 duration / until_next_release / none 原形状。
 * - 其它：duration 小时截到上限；until_next_release 的 validUntil 截到 anchor+上限；none 归一成 duration 上限。
 * - 截断/归一后已过窗（<= now）→ timeliness-expired（validity-window-passed），不改状态不耗会话。
 */
export function applyCandidateValidityPolicy(input: CandidateValidityDecisionInput): CandidateValidityDecision {
  const parsedKind = parseCandidateTimelinessKind(input.timelinessKind)
  if (parsedKind === undefined) return invalid('timelinessKind')
  const policy = candidateValidityPolicyOf({ ...input, timelinessKind: parsedKind })
  if (parsedKind === 'released-actual') {
    const anchor = finiteTime(input.timelinessAnchorAt)
    if (anchor === undefined) return invalid('timelinessAnchorAt')
    const deadline = anchor + RELEASED_ACTUAL_WINDOW_MS
    if (input.nowMs >= deadline) return expired('released-actual-window-passed')
    return Object.freeze({
      ok: true,
      timelinessKind: parsedKind,
      validityKind: 'until_next_release',
      validUntil: deadline,
      ...(input.timingUntil === undefined ? {} : { timingUntil: Math.min(input.timingUntil, deadline) }),
      capped: false,
      exempt: false
    })
  }
  const kind = input.validityKind
  if (kind !== 'duration' && kind !== 'until_next_release' && kind !== 'none') return invalid('validityKind')
  const anchor = policy.anchorAt ?? input.nowMs
  const capMs = policy.exempt ? null : policy.capMs!
  const capHours = policy.exempt ? null : policy.capHours!
  const roosterShort = !policy.exempt && isRoosterInternalAnalysisOf({ pool: input.pool, providerId: input.providerId, sourceRef: input.sourceRef })
  const timingOf = (validUntil: number): Readonly<{ timingUntil?: number }> => {
    if (input.timingUntil === undefined) return {}
    return { timingUntil: roosterShort ? Math.min(input.timingUntil, validUntil) : input.timingUntil }
  }
  if (kind === 'duration') {
    if (typeof input.validityHours !== 'number' || !Number.isInteger(input.validityHours) || input.validityHours <= 0) {
      return invalid('validityHours')
    }
    const hours = capHours === null ? input.validityHours : Math.min(input.validityHours, capHours)
    const validUntil = anchor + hours * HOUR_MS
    if (validUntil <= input.nowMs) return expired('validity-window-passed')
    return Object.freeze({
      ok: true,
      timelinessKind: parsedKind,
      validityKind: 'duration',
      validityHours: hours,
      validUntil,
      ...timingOf(validUntil),
      capped: hours !== input.validityHours,
      exempt: policy.exempt
    })
  }
  if (kind === 'until_next_release') {
    if (typeof input.validUntil !== 'number' || !Number.isFinite(input.validUntil) || input.validUntil <= 0) {
      return invalid('validUntil')
    }
    const validUntil = capMs === null ? input.validUntil : Math.min(input.validUntil, anchor + capMs)
    if (validUntil <= input.nowMs) return expired('validity-window-passed')
    return Object.freeze({
      ok: true,
      timelinessKind: parsedKind,
      validityKind: 'until_next_release',
      validUntil,
      ...timingOf(validUntil),
      capped: validUntil !== input.validUntil,
      exempt: policy.exempt
    })
  }
  // none：内部分析观点可保留；其它按上限归一成 duration。
  if (input.validUntil !== undefined && input.validUntil !== null) return invalid('validUntil-none')
  if (policy.exempt) {
    return Object.freeze({
      ok: true,
      timelinessKind: parsedKind,
      validityKind: 'none',
      ...(input.timingUntil === undefined ? {} : { timingUntil: input.timingUntil }),
      capped: false,
      exempt: true
    })
  }
  const validUntil = anchor + capMs!
  if (validUntil <= input.nowMs) return expired('validity-window-passed')
  return Object.freeze({
    ok: true,
    timelinessKind: parsedKind,
    validityKind: 'duration',
    validityHours: capHours!,
    validUntil,
    ...timingOf(validUntil),
    capped: true,
    exempt: false
  })
}

/**
 * 旧行/已存候选是否超过新上限（清理与 picked 释放共用；内部分析/released-actual 不超）：
 * - duration：hours 超过上限；或 anchor 存在且 validUntil > anchor+上限。
 * - until_next_release：anchor 存在时 validUntil > anchor+上限；anchor 缺失时以 now 为参考（剩余超过上限即超）。
 * - none：非豁免即超（必须重判/归一）。
 */
export function candidateValidityExceedsPolicyOf(input: Readonly<{
  pool?: string | null
  providerId?: string | null
  sourceRef?: string | null
  timelinessKind?: unknown
  eventAt?: number | null
  sourcePublishedAt?: number | null
  validityKind?: unknown
  validityHours?: number | null
  validUntil?: number | null
  nowMs: number
}>): boolean {
  const policy = candidateValidityPolicyOf(input)
  // §9.57 旧酉鸡不回溯：旧记录即使已存窗口 >1h，也不按新 1h 规则清理/提前过期/重排。
  if (isRoosterInternalAnalysisOf({ pool: input.pool, providerId: input.providerId, sourceRef: input.sourceRef })) return false
  if (policy.exempt || policy.timelinessKind === 'released-actual') return false
  if (input.validityKind === 'none') return true
  if (input.validityKind === 'duration') {
    if (typeof input.validityHours === 'number' && input.validityHours > (policy.capHours ?? 0)) return true
    if (policy.anchorAt !== undefined && typeof input.validUntil === 'number' && input.validUntil > policy.anchorAt + (policy.capMs ?? 0)) return true
    return false
  }
  if (input.validityKind === 'until_next_release') {
    if (typeof input.validUntil !== 'number' || !Number.isFinite(input.validUntil)) return false
    const start = policy.anchorAt ?? input.nowMs
    return input.validUntil > start + (policy.capMs ?? 0)
  }
  return false
}

/** 旧行是否已超过任何类别上限（anchor+7d <= now）：只有事件/来源锚点存在时才能证明。 */
export function candidateValidityBeyondAnyCapOf(input: Readonly<{
  eventAt?: number | null
  sourcePublishedAt?: number | null
  nowMs: number
}>): boolean {
  const anchor = finiteTime(input.eventAt) ?? finiteTime(input.sourcePublishedAt)
  return anchor !== undefined && anchor + POLICY_EARNINGS_WINDOW_MS <= input.nowMs
}
