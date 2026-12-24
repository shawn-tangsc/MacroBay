import type { DatabaseSync } from 'node:sqlite'

/**
 * 博主帖信息价值门槛（r55 §4.5）：we-media 只做自己候选的撤下，不读 intelligence 的库。
 * 只撤未成单的 active 候选（pending_gate / gate_failed / pooled），picked/used/expired/discarded 一律不动；
 * 每次撤下写一条 system 决策留痕（reason 闭集 `blogger-value-drop`）。
 */
export type ActiveBloggerCandidateRef = Readonly<{ candidateId: string; sourceRef: string }>

export const BLOGGER_VALUE_DROP_REASON = 'blogger-value-drop'
export const BLOGGER_VALUE_KEEP_RESTORE_REASON = 'blogger-value-keep'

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

/**
 * 已被「博主帖信息价值」撤下（最后一次决策是 system 的 discard + blogger-value-drop）的 x-post 候选。
 * 只认最后一条决策，避免把用户/别的原因丢弃的候选误恢复。
 */
export function listValueWithdrawnBloggerCandidateRefs(database: DatabaseSync): readonly ActiveBloggerCandidateRef[] {
  const rows = database.prepare(`
    select c.id, c.source_ref
    from we_media_candidate c
    where c.status = 'discarded' and c.source_ref like 'x-post:%'
      and exists (
        select 1 from we_media_candidate_decision d
        where d.id = (select max(d2.id) from we_media_candidate_decision d2 where d2.candidate_id = c.id)
          and d.kind = 'discard' and d.reason = ? and d.decided_by_kind = 'system' and d.decided_by = 'candidate-source-sync'
      )
    order by c.id asc
  `).all(BLOGGER_VALUE_DROP_REASON) as Array<{ id?: unknown; source_ref?: unknown }>
  return rows.flatMap((row) => {
    const sourceRef = typeof row.source_ref === 'string' ? row.source_ref : ''
    if (!sourceRef.startsWith('x-post:')) return []
    return [Object.freeze({ candidateId: String(row.id), sourceRef })]
  })
}

/**
 * 价值判成 keep 后恢复原候选（同 candidate id，不新建、不重新投递）：
 * 只恢复最后一条决策是 blogger-value-drop 的 discarded 候选，恢复为撤下前的 active 状态；
 * 写一条 system recheck 决策留痕；picked/used/expired/其它原因 discarded 一律不动。
 */
export function restoreBloggerCandidates(
  database: DatabaseSync,
  input: Readonly<{ sourceRefs: readonly string[] }>,
  nowMs: number
): readonly string[] {
  const refs = [...new Set(input.sourceRefs
    .map((ref) => ref.trim())
    .filter((ref) => ref.length > 0 && ref.startsWith('x-post:')))]
  if (refs.length === 0) return []
  const find = database.prepare(`
    select c.id,
           (select d.kind from we_media_candidate_decision d
              where d.id = (select max(d2.id) from we_media_candidate_decision d2 where d2.candidate_id = c.id)) as last_kind,
           (select d.reason from we_media_candidate_decision d
              where d.id = (select max(d2.id) from we_media_candidate_decision d2 where d2.candidate_id = c.id)) as last_reason,
           (select d.decided_by from we_media_candidate_decision d
              where d.id = (select max(d2.id) from we_media_candidate_decision d2 where d2.candidate_id = c.id)) as last_by,
           (select d.from_status from we_media_candidate_decision d
              where d.id = (select max(d2.id) from we_media_candidate_decision d2 where d2.candidate_id = c.id)) as from_status
    from we_media_candidate c
    where c.source_ref = ? and c.status = 'discarded'
  `)
  const update = database.prepare(`
    update we_media_candidate
    set status = ?, status_reason = null, status_by = null, status_at = null, updated_at = ?,
        gate_session_id = null, gate_claimed_at = null
    where id = ? and status = 'discarded'
  `)
  const insert = database.prepare(`
    insert into we_media_candidate_decision (
      candidate_id, kind, from_status, to_status, outcome, reason, decided_by_kind, decided_by, decided_at
    ) values (?, 'recheck', 'discarded', ?, 'restored', ?, 'system', 'candidate-source-sync', ?)
  `)
  const restored: string[] = []
  database.exec('begin immediate')
  try {
    for (const ref of refs) {
      const rows = find.all(ref) as Array<{
        id?: unknown; last_kind?: unknown; last_reason?: unknown; last_by?: unknown; from_status?: unknown
      }>
      for (const row of rows) {
        if (row.last_kind !== 'discard' || row.last_reason !== BLOGGER_VALUE_DROP_REASON || row.last_by !== 'candidate-source-sync') continue
        const candidateId = String(row.id)
        const fromStatus = row.from_status === 'gate_failed' || row.from_status === 'pooled' || row.from_status === 'pending_gate'
          ? String(row.from_status)
          : 'pending_gate'
        const changes = Number(update.run(fromStatus, nowMs, candidateId).changes)
        if (changes === 0) continue
        insert.run(candidateId, fromStatus, BLOGGER_VALUE_KEEP_RESTORE_REASON, nowMs)
        restored.push(candidateId)
      }
    }
    database.exec('commit')
  } catch (error) {
    database.exec('rollback')
    throw error
  }
  return restored
}
