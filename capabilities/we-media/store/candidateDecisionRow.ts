import type { DatabaseSync } from 'node:sqlite'

import type { CandidateStatus } from '../contracts/candidate'

/** 判定写口用的候选行（含判定所需有效期/时间锚点字段）。 */
export type DecisionRow = {
  id: string
  pool: string
  provider_id: string
  status: CandidateStatus
  gate_session_id: string | null
  can_write: string
  valid_until: number | null
  validity_kind: string
  validity_hours: number | null
  judged_at: number | null
  event_at: number | null
  source_published_at: number | null
  content_kind: string
  text: string
  url: string | null
  image_ref: string | null
  image_state: string
  content_hash: string
  source_ref: string | null
}

export function readDecisionRow(database: DatabaseSync, id: string): DecisionRow | undefined {
  return database.prepare(
    `select id, pool, provider_id, status, gate_session_id, can_write, valid_until,
            validity_kind, validity_hours, judged_at, event_at, source_published_at,
            content_kind, text, url, image_ref, image_state, content_hash, source_ref
       from we_media_candidate where id = ?`
  ).get(id) as DecisionRow | undefined
}
