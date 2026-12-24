import type { CandidateScoreDims } from '../contracts/candidate'

export const CANDIDATE_SCORE_VERSION = 1

const DIM_MAX: Readonly<Record<keyof CandidateScoreDims, number>> = Object.freeze({
  audience: 5,
  hook: 3,
  wallet: 3,
  timing: 3,
  source: 3,
  writable: 3
})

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
}>): boolean {
  return typeof row.score_total === 'number'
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
