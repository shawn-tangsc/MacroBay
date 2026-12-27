import type { CandidateScoreDims, CandidateTimingState } from '../contracts/candidate'
import type { PostCandidateSourceHotTopicBoard } from '../contracts/candidateSourcePort'
import { isRoosterShortWindowRow } from '../contracts/candidateValidityPolicy'

/** §9.61 评分口径代：六维换血后旧版本分（≤3）一律不算 fresh。 */
export const CANDIDATE_SCORE_VERSION = 4

const DIM_MAX: Readonly<Record<keyof CandidateScoreDims, number>> = Object.freeze({
  money: 3,
  figure: 3,
  drama: 3,
  timing: 3,
  evidence: 3,
  audience: 5,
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
  for (const key of Object.keys(record)) {
    if (!(key in DIM_MAX)) return Object.freeze({ ok: false, detail: `score.${key}` })
  }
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
      money: dims.money!,
      figure: dims.figure!,
      drama: dims.drama!,
      timing: dims.timing!,
      evidence: dims.evidence!,
      audience: dims.audience!,
    })
  })
}

/** 总分单点公式（§9.61：钱 25、话题人物 20、冲突·戏 20、当场 15、细节可核 10、受众 10；四舍五入）。 */
export function scoreTotalOf(dims: CandidateScoreDims): number {
  return Math.round(
    25 * dims.money / 3
    + 20 * dims.figure / 3
    + 20 * dims.drama / 3
    + 15 * dims.timing / 3
    + 10 * dims.evidence / 3
    + 10 * dims.audience / 5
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
  pool?: unknown
  provider_id?: unknown
  content_hash?: unknown
  score_total?: unknown
  score_content_hash?: unknown
  score_version?: unknown
  score_money?: unknown
  score_figure?: unknown
  score_drama?: unknown
  score_audience?: unknown
  score_timing?: unknown
  score_evidence?: unknown
  score_timing_until?: unknown
  valid_until?: unknown
  validity_kind?: unknown
  validity_hours?: unknown
  judged_at?: unknown
  event_at?: unknown
  source_published_at?: unknown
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
 * §9.16/§9.33 当前分（唯一纯函数，读时算、不落库）：
 * - 不 fresh（没有分或内容 hash 不匹配）→ undefined（未评分；时效窗口到期不算未评分）；
 * - 五维沿用初评；只有时效与势能折算成当前档：
 *   ① 时效窗口（timingUntil ?? valid_until）已到 → 0；
 *   ② 热点候选且当前榜可核（available 且非 stale）且 slug 不在榜 → 0；
 *   ③ 其余按剩余比例降档（起算＝事件/来源发布时刻；终点＝时效终点）：
 *      >1/2 保持、1/4–1/2 降 1 档、<1/4 归 0；无法起算则不额外衰减（不编造起算时刻）。
 * - 总分用同一个 `scoreTotalOf` 重算；0 分有效。
 */
export function currentScoreOf(
  row: CurrentScoreRow,
  nowMs: number,
  hotBoard?: PostCandidateSourceHotTopicBoard
): CurrentScore | undefined {
  if (!isScoreFresh(row)) return undefined
  const validated = validateScoreDims({
    money: row.score_money,
    figure: row.score_figure,
    drama: row.score_drama,
    audience: row.score_audience,
    timing: row.score_timing,
    evidence: row.score_evidence
  })
  if (!validated.ok) return undefined
  const baseDims = validated.dims
  const baseTiming = baseDims.timing
  const timingUntil = timingUntilOf(row)
  const validUntil = typeof row.valid_until === 'number' && Number.isFinite(row.valid_until) ? row.valid_until : null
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
  // §9.57 酉鸡 1 小时短打：有效期内不因剩余窗口比例二次衰减（到点仍归 0）；旧酉鸡 >1h 与其它候选照旧衰减。
  const roosterShort = isRoosterShortWindowRow(row)
  if (!roosterShort && timingState !== 'window-expired' && timingState !== 'off-board' && timingUntil !== null) {
    const eventAt = typeof row.event_at === 'number' && Number.isFinite(row.event_at) ? row.event_at : undefined
    const publishedAt = typeof row.source_published_at === 'number' && Number.isFinite(row.source_published_at) ? row.source_published_at : undefined
    let startAt = eventAt ?? publishedAt
    if (startAt === undefined && row.validity_kind === 'duration' && typeof row.validity_hours === 'number' && row.validity_hours > 0 && validUntil !== null) {
      startAt = validUntil - row.validity_hours * 3_600_000
    } else if (startAt === undefined && row.validity_kind === 'until_next_release' && typeof row.judged_at === 'number' && validUntil !== null && validUntil > row.judged_at) {
      startAt = row.judged_at
    }
    if (startAt !== undefined) {
      const windowMs = timingUntil - startAt
      if (windowMs <= 0) {
        if (timing !== 0) {
          timing = 0
          timingState = 'decayed'
        }
      } else if (nowMs < timingUntil) {
        const ratio = (timingUntil - nowMs) / windowMs
        if (ratio <= 0.5) {
          const nextTiming = ratio >= 0.25 ? Math.max(0, baseTiming - 1) : 0
          if (nextTiming !== baseTiming) {
            timing = nextTiming
            timingState = 'decayed'
          }
        }
      }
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
