import type { DatabaseSync } from 'node:sqlite'

import type { CandidatePool, CandidateReadContext } from '../contracts/candidate'
import { compareScoredCandidates } from './candidateOrder'
import { CANDIDATE_SCORE_VERSION, currentScoreOf } from './candidateScore'

export type AutoPickCandidate = Readonly<{
  id: string
  pool: CandidatePool
  sourceRef?: string
  scoreTotal: number
}>

export type AutoPickSelection = Readonly<{
  /** 基础可挑候选数（pooled+writable+未过期+有正文/链接，不看分）。 */
  baseCount: number
  /** 其中带 fresh 分、按 §9.13.3 排好序的候选。 */
  candidates: readonly AutoPickCandidate[]
}>

/**
 * 按钮按分自动挑选的唯一排序读口（§9.13.3）：
 * 只取 pooled+writable+未过期+有正文/链接+fresh 分；两池合并按
 * **当前总分**→hook→audience→**当前时效**→source→wallet→writable→入池时间→id 排序；未评/过期分不参与。
 * 排序比较器与候选池列表共用 `candidateOrder.ts`（§A82），两处不会漂。
 */
export function selectAutoPickCandidates(
  database: DatabaseSync,
  nowMs: number,
  context?: CandidateReadContext
): readonly AutoPickCandidate[] {
  const rows = database.prepare(
    `select id, pool, provider_id, source_ref, entered_at, content_hash, score_content_hash, score_version,
            score_total, score_money, score_figure, score_drama, score_audience, score_timing,
            score_timing_until, score_evidence, valid_until,
            validity_kind, validity_hours, judged_at, event_at, source_published_at
       from we_media_candidate
      where status = 'pooled' and can_write = 'writable'
        and (valid_until is null or valid_until > ?)
        and (length(trim(text)) > 0 or (url is not null and trim(url) <> ''))
        and score_total is not null and score_content_hash is not null
        and score_content_hash = content_hash and score_version = ${CANDIDATE_SCORE_VERSION}
      `
  ).all(nowMs) as ReadonlyArray<Record<string, unknown>>
  const prepared = rows.flatMap((raw) => {
    const current = currentScoreOf(raw, nowMs, context?.hotBoard)
    return current === undefined ? [] : [{
      raw,
      current,
      order: { ...raw, score_total: current.total, score_timing: current.dims.timing }
    }]
  })
  return Object.freeze([...prepared].sort((a, b) => compareScoredCandidates(a.order, b.order, nowMs)).map(({ raw, current }) => Object.freeze({
    id: String(raw.id),
    pool: String(raw.pool) as CandidatePool,
    ...(typeof raw.source_ref === 'string' && raw.source_ref !== '' ? { sourceRef: raw.source_ref } : {}),
    scoreTotal: current.total
  })))
}

/** 按钮一次取数：baseCount 判定 empty/scoring，candidates 用于后续热点过滤与 CAS。 */
export function autoPickSelection(
  database: DatabaseSync,
  nowMs: number,
  context?: CandidateReadContext
): AutoPickSelection {
  const base = database.prepare(
    `select count(*) as n from we_media_candidate
      where status = 'pooled' and can_write = 'writable'
        and (valid_until is null or valid_until > ?)
        and (length(trim(text)) > 0 or (url is not null and trim(url) <> ''))`
  ).get(nowMs) as { n: number }
  return Object.freeze({
    baseCount: Number(base.n),
    candidates: selectAutoPickCandidates(database, nowMs, context)
  })
}
