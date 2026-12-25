import type { CandidateScoreDims, CandidateTimingState } from '../contracts/candidate'
import type { PostCandidateSourceHotTopicBoard } from '../contracts/candidateSourcePort'

/** §9.19 评分口径代：口径收紧后旧版本分不算 fresh。 */
export const CANDIDATE_SCORE_VERSION = 2

const DIM_MAX: Readonly<Record<keyof CandidateScoreDims, number>> = Object.freeze({
  audience: 5,
  hook: 3,
  wallet: 3,
  timing: 3,
  source: 3,
  writable: 3
})

/** 各维满档（界面「档位 / 满档」的唯一来源，不另抄）。 */
export const CANDIDATE_SCORE_DIM_MAX = DIM_MAX

export type ScoreDimsValidation =
  | Readonly<{ ok: true; dims: CandidateScoreDims }>
  | Readonly<{ ok: false; detail: string }>

/** 六维形状/整数/范围校验（缺失、非整数、越界都具名拒绝；不补 0、不猜默认值）。 */
export function validateScoreDims(raw: unknown): ScoreDimsValidation {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return Object.freeze({ ok: false, detail: 'score' })
  const record = raw as Record<string, unknown>
  const dims: Partial<Record<keyof CandidateScoreDims, number>> = {}
  for (const key of Object.keys(DIM_MAX) as Array<keyof CandidateScoreDims>) {
    const value = record[key]
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > DIM_MAX[key]) {
      return Object.freeze({ ok: false, detail: `score.${key}` })
    }
    dims[key] = value
  }
  return Object.freeze({
    ok: true,
    dims: Object.freeze({
      audience: dims.audience!,
      hook: dims.hook!,
      wallet: dims.wallet!,
      timing: dims.timing!,
      source: dims.source!,
      writable: dims.writable!
    })
  })
}

/** 总分单点公式（§9.13；四舍五入，不设及格线/不判内容）。 */
export function scoreTotalOf(dims: CandidateScoreDims): number {
  return Math.round(
    25 * dims.audience / 5
    + 25 * dims.hook / 3
    + 20 * dims.wallet / 3
    + 15 * dims.timing / 3
    + 10 * dims.source / 3
    + 5 * dims.writable / 3
  )
}

/** 分数有效性：有总分且评分时记录的 content_hash 等于当前内容 hash（旧分不套新文）。 */
export function isScoreFresh(row: Readonly<{
  score_total?: unknown
  score_content_hash?: unknown
  content_hash?: unknown
  score_version?: unknown
}>): boolean {
  return typeof row.score_total === 'number'
    && row.score_version === CANDIDATE_SCORE_VERSION
    && typeof row.score_content_hash === 'string'
    && row.score_content_hash !== ''
    && typeof row.content_hash === 'string'
    && row.score_content_hash === row.content_hash
}

export function parseStoredScoreDims(value: unknown): CandidateScoreDims | undefined {
  if (typeof value !== 'string' || value === '') return undefined
  try {
    const validated = validateScoreDims(JSON.parse(value))
    return validated.ok ? validated.dims : undefined
  } catch {
    return undefined
  }
}

/** 时效窗口终点：优先初评/补评给的 score_timing_until，缺省用有效期终点（旧行兜底）；都空不折算。 */
export function timingUntilOf(row: Readonly<{
  score_timing_until?: unknown
  valid_until?: unknown
}>): number | null {
  if (typeof row.score_timing_until === 'number' && Number.isFinite(row.score_timing_until)) return row.score_timing_until
  if (typeof row.valid_until === 'number' && Number.isFinite(row.valid_until)) return row.valid_until
  return null
}

/** 工具入参里的时刻（ISO 或毫秒）；解析不到返回 undefined（不猜现在）。 */
export function parseTimingUntil(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

const HOT_TOPIC_PREFIX = 'square-hot-topic:'

/** 热点候选的 slug（非热点/认不出返回 undefined）。 */
export function hotSlugOf(sourceRef: unknown): string | undefined {
  if (typeof sourceRef !== 'string' || !sourceRef.startsWith(HOT_TOPIC_PREFIX)) return undefined
  const slug = sourceRef.slice(HOT_TOPIC_PREFIX.length)
  return slug === '' ? undefined : slug
}

export type CurrentScoreRow = Readonly<{
  content_hash?: unknown
  score_total?: unknown
  score_content_hash?: unknown
  score_version?: unknown
  score_audience?: unknown
  score_hook?: unknown
  score_wallet?: unknown
  score_timing?: unknown
  score_source?: unknown
  score_writable?: unknown
  score_timing_until?: unknown
  valid_until?: unknown
  source_ref?: unknown
}>

export type CurrentScore = Readonly<{
  total: number
  dims: CandidateScoreDims
  timingBase: number
  timingUntil: number | null
  timingState: CandidateTimingState
}>

/**
 * §9.16 当前分（唯一纯函数，读时算、不落库）：
 * - 不 fresh（没有分或内容 hash 不匹配）→ undefined（未评分；时效窗口到期不算未评分）；
 * - 五维沿用初评；只有时效与势能折算成当前档：
 *   ① 时效窗口（timingUntil ?? valid_until）已到 → 0；
 *   ② 热点候选且当前榜可核（available 且非 stale）且 slug 不在榜 → 0；
 *   ③ 其余（在榜/榜不可核/未提供/非热点/窗口未到）→ 保持初评档（不自动加档/降档）。
 * - 总分用同一个 `scoreTotalOf` 重算；0 分有效。
 */
export function currentScoreOf(
  row: CurrentScoreRow,
  nowMs: number,
  hotBoard?: PostCandidateSourceHotTopicBoard
): CurrentScore | undefined {
  if (!isScoreFresh(row)) return undefined
  const validated = validateScoreDims({
    audience: row.score_audience,
    hook: row.score_hook,
    wallet: row.score_wallet,
    timing: row.score_timing,
    source: row.score_source,
    writable: row.score_writable
  })
  if (!validated.ok) return undefined
  const baseDims = validated.dims
  const baseTiming = baseDims.timing
  const timingUntil = timingUntilOf(row)
  const slug = hotSlugOf(row.source_ref)
  let timing = baseTiming
  let timingState: CandidateTimingState = slug === undefined ? 'static' : 'held'
  if (timingUntil !== null && nowMs >= timingUntil) {
    timing = 0
    timingState = 'window-expired'
  } else if (slug !== undefined) {
    if (hotBoard === undefined || hotBoard.state !== 'available' || hotBoard.stale === true) {
      timingState = 'unchecked'
    } else if (!hotBoard.items.some((item) => item.slug === slug)) {
      timing = 0
      timingState = 'off-board'
    }
  }
  const dims = Object.freeze({ ...baseDims, timing })
  return Object.freeze({
    total: scoreTotalOf(dims),
    dims,
    timingBase: baseTiming,
    timingUntil,
    timingState
  })
}
