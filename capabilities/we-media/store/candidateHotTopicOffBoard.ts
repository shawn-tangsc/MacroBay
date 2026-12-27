import type { DatabaseSync } from 'node:sqlite'

export const HOT_TOPIC_OFF_BOARD_REASON = '热点已掉榜，移出候选池'
export const HOT_TOPIC_OFF_BOARD_DECIDED_BY = 'candidate-source-sync'

/**
 * §9.61.4 热点掉榜主动移出：只把仍 pooled 的 square-hot-topic:<slug> 候选移出；
 * picked/used/pending_gate 不动；不删记录，写 discard 决策留痕；幂等。
 */
export function discardOffBoardHotTopicCandidates(
  database: DatabaseSync,
  input: Readonly<{ onBoardSlugs: readonly string[] }>,
  nowMs: number
): readonly string[] {
  const onBoard = new Set(input.onBoardSlugs.map((slug) => slug.trim()).filter((slug) => slug !== ''))
  const rows = database.prepare(
    `select id, source_ref from we_media_candidate
      where status = 'pooled' and source_ref like 'square-hot-topic:%'
      order by id asc`
  ).all() as Array<{ id?: unknown; source_ref?: unknown }>
  const update = database.prepare(
    `update we_media_candidate
        set status = 'discarded', status_reason = ?, status_by = 'system', status_at = ?, updated_at = ?,
            gate_session_id = null, gate_claimed_at = null
      where id = ? and status = 'pooled'`
  )
  const insert = database.prepare(
    `insert into we_media_candidate_decision (
       candidate_id, kind, from_status, to_status, outcome, reason, decided_by_kind, decided_by, decided_at
     ) values (?, 'discard', 'pooled', 'discarded', 'hot-topic-off-board', ?, 'system', ?, ?)`
  )
  const discarded: string[] = []
  database.exec('begin immediate')
  try {
    for (const row of rows) {
      const sourceRef = typeof row.source_ref === 'string' ? row.source_ref : ''
      if (!sourceRef.startsWith('square-hot-topic:')) continue
      const slug = sourceRef.slice('square-hot-topic:'.length)
      if (slug === '' || onBoard.has(slug)) continue
      const id = String(row.id)
      const changes = Number(update.run(HOT_TOPIC_OFF_BOARD_REASON, nowMs, nowMs, id).changes)
      if (changes === 0) continue
      insert.run(id, HOT_TOPIC_OFF_BOARD_REASON, HOT_TOPIC_OFF_BOARD_DECIDED_BY, nowMs)
      discarded.push(id)
    }
    database.exec('commit')
  } catch (error) {
    database.exec('rollback')
    throw error
  }
  return Object.freeze(discarded)
}
