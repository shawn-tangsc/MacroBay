import type { DatabaseSync } from 'node:sqlite'

import type { CandidateStatus } from '../contracts/candidate'

/** #85 旧未采用热点候选一次性补证用的只读行（仅 pending_gate/pooled；不动其它状态）。 */
export type HotTopicProofBackfillTarget = Readonly<{
  id: string
  sourceRef: string
  status: CandidateStatus
  title?: string
  text: string
  url?: string
  sourceLabel?: string
  gateSessionId?: string
  enteredAt: number
}>

export type HotTopicProofBackfillSnapshot = Readonly<{
  /** 完整 we_media_candidate 原始行（全列，供人工回滚恢复）。 */
  candidates: readonly Record<string, unknown>[]
  /** 关联 we_media_candidate_decision 原始行。 */
  decisions: readonly Record<string, unknown>[]
}>

export function listHotTopicProofBackfillTargets(database: DatabaseSync): readonly HotTopicProofBackfillTarget[] {
  const rows = database.prepare(`
    select id, source_ref, status, title, text, url, source_label, gate_session_id, entered_at
      from we_media_candidate
     where source_ref like 'square-hot-topic:%'
       and status in ('pending_gate', 'pooled')
     order by entered_at asc, id asc
  `).all() as Array<Record<string, unknown>>
  return rows.map((row) => ({
    id: String(row.id),
    sourceRef: String(row.source_ref),
    status: row.status as CandidateStatus,
    ...(typeof row.title === 'string' ? { title: row.title } : {}),
    text: String(row.text ?? ''),
    ...(typeof row.url === 'string' ? { url: row.url } : {}),
    ...(typeof row.source_label === 'string' ? { sourceLabel: row.source_label } : {}),
    ...(typeof row.gate_session_id === 'string' && row.gate_session_id !== '' ? { gateSessionId: row.gate_session_id } : {}),
    enteredAt: Number(row.entered_at ?? 0)
  }))
}

export function snapshotHotTopicProofBackfill(
  database: DatabaseSync,
  candidateIds: readonly string[]
): HotTopicProofBackfillSnapshot {
  const ids = [...new Set(candidateIds)]
  if (ids.length === 0) return { candidates: [], decisions: [] }
  const placeholders = ids.map(() => '?').join(', ')
  const candidates = database.prepare(
    `select * from we_media_candidate where id in (${placeholders}) order by id asc`
  ).all(...ids) as Array<Record<string, unknown>>
  const decisions = database.prepare(
    `select * from we_media_candidate_decision where candidate_id in (${placeholders}) order by candidate_id asc, id asc`
  ).all(...ids) as Array<Record<string, unknown>>
  return { candidates, decisions }
}
