import type { DatabaseSync } from 'node:sqlite'

import type { CandidatePool } from '../contracts/candidate'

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
 * 总分→hook→audience→timing→source→wallet→writable→入池时间→id 排序；未评/过期分不参与。
 */
export function selectAutoPickCandidates(database: DatabaseSync, nowMs: number): readonly AutoPickCandidate[] {
  const rows = database.prepare(
    `select id, pool, source_ref, score_total
       from we_media_candidate
      where status = 'pooled' and can_write = 'writable'
        and (valid_until is null or valid_until > ?)
        and (length(trim(text)) > 0 or (url is not null and trim(url) <> ''))
        and score_total is not null and score_content_hash is not null
        and score_content_hash = content_hash
      order by score_total desc, score_hook desc, score_audience desc, score_timing desc,
               score_source desc, score_wallet desc, score_writable desc, entered_at asc, id asc`
  ).all(nowMs) as ReadonlyArray<Record<string, unknown>>
  return Object.freeze(rows.map((raw) => Object.freeze({
    id: String(raw.id),
    pool: String(raw.pool) as CandidatePool,
    ...(typeof raw.source_ref === 'string' && raw.source_ref !== '' ? { sourceRef: raw.source_ref } : {}),
    scoreTotal: Number(raw.score_total)
  })))
}

/** 按钮一次取数：baseCount 判定 empty/scoring，candidates 用于后续热点过滤与 CAS。 */
export function autoPickSelection(database: DatabaseSync, nowMs: number): AutoPickSelection {
  const base = database.prepare(
    `select count(*) as n from we_media_candidate
      where status = 'pooled' and can_write = 'writable'
        and (valid_until is null or valid_until > ?)
        and (length(trim(text)) > 0 or (url is not null and trim(url) <> ''))`
  ).get(nowMs) as { n: number }
  return Object.freeze({
    baseCount: Number(base.n),
    candidates: selectAutoPickCandidates(database, nowMs)
  })
}
