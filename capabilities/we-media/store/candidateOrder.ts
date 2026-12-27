/**
 * 候选排序的**唯一比较器**（§9.13 按钮按分选材 + §A82 候选池按分倒序）。
 *
 * 为什么单列一份：按钮取第一名与候选池列表顺序必须一致（PRD v38：列表第一张有分卡＝按钮会选的候选）。
 * 两处各写一份 SQL ORDER BY / JS 比较器，改一处漏一处就会漂。这里一份，两处共用。
 *
 * 规则（有新鲜分）：
 * 总分 DESC → 爆点 hook DESC → 受众 audience DESC → 时效 timing DESC → 来源 source DESC →
 * 钱包 wallet DESC → 可写 writable DESC → 入池时间旧→新（entered_at ASC）→ 候选 id ASC。
 *
 * 候选池列表额外：未评分（无分或分过期，`isScoreFresh` 为假）全部排在有分之后，
 * 组内入池时间新→旧（entered_at DESC）→ id ASC。
 */
import { isScoreFresh } from './candidateScore'
import { isRoosterShortWindowRow } from '../contracts/candidateValidityPolicy'

type CandidateOrderRow = Readonly<Record<string, unknown>>

const numericOf = (value: unknown): number => {
  if (typeof value === 'number') return value
  if (typeof value === 'bigint') return Number(value)
  if (typeof value === 'string' && value.trim() !== '') return Number(value)
  return Number.NEGATIVE_INFINITY
}

const descOf = (a: unknown, b: unknown): number => {
  const left = numericOf(a)
  const right = numericOf(b)
  if (left === right) return 0
  return left < right ? 1 : -1
}

const ascOf = (a: unknown, b: unknown): number => {
  const left = numericOf(a)
  const right = numericOf(b)
  if (left === right) return 0
  return left < right ? -1 : 1
}

const textAscOf = (a: unknown, b: unknown): number => {
  const left = typeof a === 'string' ? a : String(a ?? '')
  const right = typeof b === 'string' ? b : String(b ?? '')
  if (left === right) return 0
  return left < right ? -1 : 1
}

const SCORE_DESC_KEYS = [
  'score_total', 'score_money', 'score_figure', 'score_drama',
  'score_timing', 'score_evidence', 'score_audience'
] as const

/**
 * §9.57 酉鸡 1 小时短打最高优先层：provider=zodiac-rooster、内部分析来源、已存窗口 ≤1h、未过期。
 * 只读结构化字段与时刻，不读正文；未评分/过期不在此判（由调用方先过滤）。
 */
export function isRoosterShortPriorityRow(row: CandidateOrderRow, nowMs: number): boolean {
  if (typeof row.valid_until !== 'number' || !Number.isFinite(row.valid_until) || !(row.valid_until > nowMs)) return false
  return isRoosterShortWindowRow({
    provider_id: row.provider_id, pool: row.pool, source_ref: row.source_ref,
    validity_kind: row.validity_kind, validity_hours: row.validity_hours,
    valid_until: row.valid_until, event_at: row.event_at, source_published_at: row.source_published_at
  })
}

/** 按钮按分选材同一次序（只用于有新鲜分的候选）。 */
export function compareScoredCandidates(a: CandidateOrderRow, b: CandidateOrderRow, nowMs: number): number {
  const aRooster = isRoosterShortPriorityRow(a, nowMs)
  const bRooster = isRoosterShortPriorityRow(b, nowMs)
  if (aRooster !== bRooster) return aRooster ? -1 : 1
  for (const key of SCORE_DESC_KEYS) {
    const diff = descOf(a[key], b[key])
    if (diff !== 0) return diff
  }
  const entered = ascOf(a.entered_at, b.entered_at)
  if (entered !== 0) return entered
  return textAscOf(a.id, b.id)
}

/** 候选池列表：有新鲜分的在前（同一比较器）；未评分在后，入池时间新→旧→id 升序。 */
export function compareBoardCandidates(a: CandidateOrderRow, b: CandidateOrderRow, nowMs: number): number {
  const aFresh = isScoreFresh(a)
  const bFresh = isScoreFresh(b)
  if (aFresh !== bFresh) return aFresh ? -1 : 1
  if (aFresh) return compareScoredCandidates(a, b, nowMs)
  const entered = descOf(a.entered_at, b.entered_at)
  if (entered !== 0) return entered
  return textAscOf(a.id, b.id)
}
