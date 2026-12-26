import type { DatabaseSync } from 'node:sqlite'

import type { CandidatePool, CandidateSourceKind } from '../contracts/candidate'
import type { PickedCandidateSource } from './candidatePick'

export type CandidateDirectPickFailure = 'not-found' | 'expired' | 'unusable' | 'gone'

export type CandidateDirectPickResult =
  | Readonly<{ ok: true; candidate: PickedCandidateSource }>
  | Readonly<{ ok: false; reason: CandidateDirectPickFailure; detail?: string }>

const DIRECT_COLUMNS_SQL = `
  id, pool, status, can_write, valid_until, text, title, url,
  source_kind, source_ref, source_label, provider_label, source_published_at, user_request
`

type DirectRow = Readonly<{
  id: string
  pool: string
  status: string
  can_write: string
  valid_until: number | null
  text: string
  title: string | null
  url: string | null
  source_kind: string
  source_ref: string | null
  source_label: string | null
  provider_label: string | null
  source_published_at: number | null
  user_request: string | null
}>

function textOf(value: string | null | undefined): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function numberOrUndefined(value: number | null | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * 候选卡右键用户点名直起单（§9.12）：不读不写 pickPass、不签/不查 pass；只守四项底线
 * （存在、pooled+writable、未过期、text 非空或 url 非空）。同一事务 CAS picked + decision(user)。
 */
export function pickCandidateDirect(
  database: DatabaseSync,
  input: Readonly<{ candidateId: string; reason?: string }>,
  nowMs: number
): CandidateDirectPickResult {
  const candidateId = typeof input.candidateId === 'string' ? input.candidateId.trim() : ''
  if (candidateId === '') return Object.freeze({ ok: false, reason: 'not-found' })
  database.exec('begin immediate')
  try {
    const row = database.prepare(
      `select ${DIRECT_COLUMNS_SQL} from we_media_candidate where id = ?`
    ).get(candidateId) as DirectRow | undefined
    if (row === undefined) {
      database.exec('rollback')
      return Object.freeze({ ok: false, reason: 'not-found' })
    }
    if (row.status === 'expired' || (row.status === 'pooled' && row.valid_until !== null && row.valid_until <= nowMs)) {
      database.exec('rollback')
      return Object.freeze({ ok: false, reason: 'expired' })
    }
    if (row.status !== 'pooled') {
      database.exec('rollback')
      return Object.freeze({ ok: false, reason: 'gone' })
    }
    if (row.can_write !== 'writable' || (row.text.trim() === '' && textOf(row.url) === undefined)) {
      database.exec('rollback')
      return Object.freeze({ ok: false, reason: 'unusable' })
    }
    const changed = database.prepare(
      `update we_media_candidate
          set status = 'picked', picked_by = 'user', picked_at = ?, picked_post_id = null, updated_at = ?
        where id = ? and status = 'pooled' and can_write = 'writable'
          and (valid_until is null or valid_until > ?)`
    ).run(nowMs, nowMs, candidateId, nowMs)
    if (Number(changed.changes) !== 1) {
      const again = database.prepare(
        `select status, valid_until from we_media_candidate where id = ?`
      ).get(candidateId) as Readonly<{ status: string; valid_until: number | null }> | undefined
      database.exec('rollback')
      if (again !== undefined && (again.status === 'expired'
        || (again.status === 'pooled' && again.valid_until !== null && again.valid_until <= nowMs))) {
        return Object.freeze({ ok: false, reason: 'expired' })
      }
      return Object.freeze({ ok: false, reason: 'gone' })
    }
    database.prepare(
      `insert into we_media_candidate_decision (
        candidate_id, kind, from_status, to_status, outcome, reason, decided_by_kind, decided_by, decided_at
      ) values (?, 'pick', 'pooled', 'picked', 'picked', ?, 'user', 'user', ?)`
    ).run(candidateId, input.reason ?? 'context-menu', nowMs)
    database.exec('commit')
    return Object.freeze({
      ok: true,
      candidate: Object.freeze({
        id: row.id,
        role: 'primary' as const,
        pool: row.pool as CandidatePool,
        text: row.text,
        ...(textOf(row.title) === undefined ? {} : { title: String(row.title) }),
        ...(textOf(row.url) === undefined ? {} : { url: String(row.url) }),
        sourceKind: row.source_kind as CandidateSourceKind,
        ...(textOf(row.source_ref) === undefined ? {} : { sourceRef: String(row.source_ref) }),
        ...(textOf(row.source_label) === undefined ? {} : { sourceLabel: String(row.source_label) }),
        ...(textOf(row.provider_label) === undefined ? {} : { providerLabel: String(row.provider_label) }),
        ...(numberOrUndefined(row.source_published_at) === undefined ? {} : { sourcePublishedAt: row.source_published_at! }),
        ...(textOf(row.user_request) === undefined ? {} : { userRequest: String(row.user_request) })
      })
    })
  } catch (error) {
    try {
      database.exec('rollback')
    } catch {
      // 事务已结束时忽略；错误仍上抛。
    }
    throw error
  }
}
