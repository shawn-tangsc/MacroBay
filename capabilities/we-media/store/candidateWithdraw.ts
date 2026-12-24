import type { DatabaseSync } from 'node:sqlite'

/**
 * 博主帖信息价值门槛（r55 §4.5）：we-media 只做自己候选的撤下，不读 intelligence 的库。
 * 只撤未成单的 active 候选（pending_gate / gate_failed / pooled），picked/used/expired/discarded 一律不动；
 * 每次撤下写一条 system 决策留痕（reason 闭集 `blogger-value-drop`）。
 */
export type ActiveBloggerCandidateRef = Readonly<{ candidateId: string; sourceRef: string }>

export function listActiveBloggerCandidateRefs(database: DatabaseSync): readonly ActiveBloggerCandidateRef[] {
  const rows = database.prepare(`
    select id, source_ref from we_media_candidate
    where status in ('pending_gate','gate_failed','pooled') and source_ref like 'x-post:%'
    order by id asc
  `).all() as Array<{ id?: unknown; source_ref?: unknown }>
  return rows.flatMap((row) => {
    const sourceRef = typeof row.source_ref === 'string' ? row.source_ref : ''
    if (!sourceRef.startsWith('x-post:')) return []
    return [Object.freeze({ candidateId: String(row.id), sourceRef })]
  })
}

export function withdrawBloggerCandidates(
  database: DatabaseSync,
  input: Readonly<{ sourceRefs: readonly string[]; reason: string }>,
  nowMs: number
): readonly string[] {
  const refs = [...new Set(input.sourceRefs
    .map((ref) => ref.trim())
    .filter((ref) => ref.length > 0 && ref.startsWith('x-post:')))]
  const reason = input.reason.trim()
  if (refs.length === 0 || reason.length === 0) return []
  const find = database.prepare(`
    select id, status from we_media_candidate
    where source_ref = ? and status in ('pending_gate','gate_failed','pooled')
  `)
  const update = database.prepare(`
    update we_media_candidate
    set status = 'discarded', status_reason = ?, status_by = 'system', status_at = ?, updated_at = ?,
        gate_session_id = null, gate_claimed_at = null
    where id = ? and status = ?
  `)
  const insert = database.prepare(`
    insert into we_media_candidate_decision (
      candidate_id, kind, from_status, to_status, outcome, reason, decided_by_kind, decided_by, decided_at
    ) values (?, 'discard', ?, 'discarded', 'discarded', ?, 'system', 'candidate-source-sync', ?)
  `)
  const withdrawn: string[] = []
  database.exec('begin immediate')
  try {
    for (const ref of refs) {
      const rows = find.all(ref) as Array<{ id?: unknown; status?: unknown }>
      for (const row of rows) {
        const candidateId = String(row.id)
        const fromStatus = String(row.status)
        const changes = Number(update.run(reason, nowMs, nowMs, candidateId, fromStatus).changes)
        if (changes === 0) continue
        insert.run(candidateId, fromStatus, reason, nowMs)
        withdrawn.push(candidateId)
      }
    }
    database.exec('commit')
  } catch (error) {
    database.exec('rollback')
    throw error
  }
  return withdrawn
}
