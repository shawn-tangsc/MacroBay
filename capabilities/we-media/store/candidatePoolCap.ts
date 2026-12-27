import type { DatabaseSync } from 'node:sqlite'

import type { CandidatePool, CandidateReadContext, CandidateScoreDims } from '../contracts/candidate'
import { compareBoardCandidates } from './candidateOrder'
import { currentScoreOf, type CurrentScore } from './candidateScore'
import { candidateVisibleSql } from './candidateVisible'

/** 两池各保留 10 条（单一常量；素材/观点各自独立计数）。 */
export const CANDIDATE_POOL_CAP = 10

export const POOL_CAP_DROP_REASON = '超出每池 10 条上限，分数未高于末位候选'
export const POOL_CAP_EVICT_REASON = '超出每池 10 条上限，被更高分新候选挤出'
export const POOL_CAP_TRIM_REASON = '两池各保留 10 条，一次性整理移出'
export const POOL_CAP_DECIDED_BY = 'candidate-pool-cap'

export type PoolAdmission = 'admitted' | 'evicted' | 'dropped'

export type PoolAdmissionResult = Readonly<{
  admission: PoolAdmission
  evictedId?: string
}>

type RawCandidate = Record<string, unknown>

function visibleRowsOfPool(database: DatabaseSync, pool: CandidatePool, nowMs: number): RawCandidate[] {
  return database.prepare(
    `select * from we_media_candidate c
      where c.pool = ? and ${candidateVisibleSql('c')}`
  ).all(pool, nowMs) as RawCandidate[]
}

function orderedRowsOf(rows: readonly RawCandidate[], nowMs: number, context?: CandidateReadContext): RawCandidate[] {
  const prepared = rows.map((raw) => {
    const current = currentScoreOf(raw, nowMs, context?.hotBoard)
    return {
      raw,
      order: current === undefined
        ? raw
        : { ...raw, score_total: current.total, score_timing: current.dims.timing }
    }
  })
  return prepared.sort((a, b) => compareBoardCandidates(a.order, b.order, nowMs)).map((entry) => entry.raw)
}

/**
 * §9.20 准入（decideCandidate 事务内调用）：
 * 可见条数 < 10 → admitted；满/超 10 时只在可挤出 pooled（可写未过期）里取比较器末位，
 * 新候选当前总分严格高于末位才 evicted，否则 dropped；picked 计入名额但不可挤出。
 */
export function admitCandidateToPool(
  database: DatabaseSync,
  input: Readonly<{
    pool: CandidatePool
    candidateId: string
    newScore: CurrentScore
    nowMs: number
    context?: CandidateReadContext
  }>
): PoolAdmissionResult {
  const visible = visibleRowsOfPool(database, input.pool, input.nowMs)
  if (visible.length < CANDIDATE_POOL_CAP) return Object.freeze({ admission: 'admitted' })
  const evictable = visible.filter((raw) =>
    raw.status === 'pooled' && raw.can_write === 'writable'
    && (raw.valid_until === null || raw.valid_until === undefined || Number(raw.valid_until) > input.nowMs))
  if (evictable.length === 0) return Object.freeze({ admission: 'dropped' })
  const ordered = orderedRowsOf(evictable, input.nowMs, input.context)
  const last = ordered[ordered.length - 1]
  if (last === undefined) return Object.freeze({ admission: 'dropped' })
  const lastScore = currentScoreOf(last, input.nowMs, input.context?.hotBoard)
  if (lastScore === undefined || input.newScore.total > lastScore.total) {
    return Object.freeze({ admission: 'evicted', evictedId: String(last.id) })
  }
  return Object.freeze({ admission: 'dropped' })
}

export type PoolTrimPlanItem = Readonly<{
  id: string
  pool: CandidatePool
  status: string
  canWrite: string
  validUntil?: number
  scoreTotal?: number
  scoreDims?: CandidateScoreDims
  currentScore?: number
  timingState?: string
}>

export type PoolTrimPoolPlan = Readonly<{
  visible: number
  keep: readonly string[]
  discard: readonly string[]
}>

export type PoolTrimPlan = Readonly<{
  material: PoolTrimPoolPlan
  view: PoolTrimPoolPlan
  items: readonly PoolTrimPlanItem[]
}>

function scoreDimsOf(raw: RawCandidate): CandidateScoreDims | undefined {
  const money = raw.score_money
  const figure = raw.score_figure
  const drama = raw.score_drama
  const timing = raw.score_timing
  const evidence = raw.score_evidence
  const audience = raw.score_audience
  if (
    typeof money !== 'number' || typeof figure !== 'number' || typeof drama !== 'number'
    || typeof timing !== 'number' || typeof evidence !== 'number' || typeof audience !== 'number'
  ) return undefined
  return Object.freeze({ money, figure, drama, timing, evidence, audience })
}

/** §9.20 一次性整理计划（只读）：每池按当前比较器保留前 10，picked 必留，其余名额按序给 pooled。 */
export function poolTrimPlan(
  database: DatabaseSync,
  nowMs: number,
  context?: CandidateReadContext
): PoolTrimPlan {
  const rows = database.prepare(
    `select * from we_media_candidate c
      where c.pool in ('material', 'view') and ${candidateVisibleSql('c')}`
  ).all(nowMs) as RawCandidate[]
  const byPool: Record<CandidatePool, RawCandidate[]> = { material: [], view: [] }
  for (const raw of rows) {
    const pool = raw.pool === 'view' ? 'view' : 'material'
    byPool[pool].push(raw)
  }
  const items: PoolTrimPlanItem[] = []
  const planOf = (pool: CandidatePool): PoolTrimPoolPlan => {
    const ordered = orderedRowsOf(byPool[pool], nowMs, context)
    for (const raw of ordered) {
      const current = currentScoreOf(raw, nowMs, context?.hotBoard)
      const scoreDims = scoreDimsOf(raw)
      items.push(Object.freeze({
        id: String(raw.id),
        pool,
        status: String(raw.status),
        canWrite: String(raw.can_write),
        ...(typeof raw.valid_until === 'number' ? { validUntil: raw.valid_until } : {}),
        ...(typeof raw.score_total === 'number' ? { scoreTotal: raw.score_total } : {}),
        ...(scoreDims === undefined ? {} : { scoreDims }),
        ...(current === undefined ? {} : { currentScore: current.total }),
        ...(current?.timingState === undefined ? {} : { timingState: current.timingState })
      }))
    }
    const picked = ordered.filter((raw) => raw.status === 'picked')
    const pooled = ordered.filter((raw) => raw.status === 'pooled')
    const keepPooledCount = Math.max(0, CANDIDATE_POOL_CAP - picked.length)
    const keepPooled = pooled.slice(0, keepPooledCount)
    const discard = pooled.slice(keepPooledCount)
    return Object.freeze({
      visible: ordered.length,
      keep: Object.freeze([...picked, ...keepPooled].map((raw) => String(raw.id))),
      discard: Object.freeze(discard.map((raw) => String(raw.id)))
    })
  }
  const material = planOf('material')
  const view = planOf('view')
  return Object.freeze({ material, view, items: Object.freeze(items) })
}

/** 两池任一可见条数 >10（条件调度唯一判据）。 */
export function hasPoolOverCap(database: DatabaseSync, nowMs: number): boolean {
  const rows = database.prepare(
    `select c.pool as pool, count(*) as n from we_media_candidate c
      where c.pool in ('material', 'view') and ${candidateVisibleSql('c')}
      group by c.pool`
  ).all(nowMs) as ReadonlyArray<Record<string, unknown>>
  return rows.some((row) => Number(row.n ?? 0) > CANDIDATE_POOL_CAP)
}

/** 应用整理计划：只把仍 pooled+writable+未过期的计划内候选改 discarded 并留痕；不删记录。 */
export function applyPoolTrim(database: DatabaseSync, plan: PoolTrimPlan, nowMs: number): number {
  database.exec('begin immediate')
  try {
    let discarded = 0
    const ids = [...plan.material.discard, ...plan.view.discard]
    for (const id of ids) {
      const changed = database.prepare(
        `update we_media_candidate
            set status = 'discarded', status_reason = ?, status_by = ?, status_at = ?, updated_at = ?,
                gate_session_id = null, gate_claimed_at = null
          where id = ? and status = 'pooled' and can_write = 'writable'
            and (valid_until is null or valid_until > ?)`
      ).run(POOL_CAP_TRIM_REASON, POOL_CAP_DECIDED_BY, nowMs, nowMs, id, nowMs)
      if (Number(changed.changes) !== 1) continue
      database.prepare(
        `insert into we_media_candidate_decision (
           candidate_id, kind, from_status, to_status, outcome, reason, decided_by_kind, decided_by, decided_at
         ) values (?, 'discard', 'pooled', 'discarded', 'pool-cap-trim', ?, 'system', ?, ?)`
      ).run(id, POOL_CAP_TRIM_REASON, POOL_CAP_DECIDED_BY, nowMs)
      discarded += 1
    }
    database.exec('commit')
    return discarded
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}
