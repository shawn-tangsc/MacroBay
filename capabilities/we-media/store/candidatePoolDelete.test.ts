import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createPublishBoardStore } from './publishBoardStore'
import type { CandidatePool } from '../contracts/candidate'

const NOW = 50_000_000_000
const SCORE = { money: 2, figure: 2, drama: 2, timing: 3, evidence: 2, audience: 2 }

function seeded() {
  const db = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(db, () => state.now)
  return { db, store, state }
}

function accepted(
  store: ReturnType<typeof createPublishBoardStore>,
  key: string,
  pool: CandidatePool = 'material'
): string {
  const submitted = store.submitCandidate({
    pool, contentKind: 'text', text: `候选 ${key}`, title: `标题 ${key}`,
    providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
    sourceKind: 'news', sourceRef: `news:${key}`, sourceLabel: key, idempotencyKey: `key-${key}`
  })
  if (!submitted.ok) throw new Error(submitted.detail)
  const id = submitted.candidate.id
  const session = `sess-${key}`
  expect(store.claimNextPendingGate(session)?.candidate.id).toBe(id)
  const decided = store.decideCandidate({
    candidateId: id, sessionId: session, outcome: 'accept', canWrite: 'writable',
    validityKind: 'duration', validityHours: 12, score: SCORE, reason: '可写'
  })
  if (!decided.ok) throw new Error(decided.reason)
  return id
}

function rowOf(db: DatabaseSync, id: string): Record<string, unknown> {
  return db.prepare('select * from we_media_candidate where id = ?').get(id) as Record<string, unknown>
}

function decisionsOf(db: DatabaseSync, id: string): Array<Record<string, unknown>> {
  return db.prepare('select * from we_media_candidate_decision where candidate_id = ? order by id asc').all(id) as Array<Record<string, unknown>>
}

describe('§9.53 用户右键删除 store 写口 discardPooledCandidateByUser', () => {
  it('可见未过期的 pooled → discarded + user 留痕；不删行、不改其它列、不自动补位', () => {
    const { db, store } = seeded()
    const keep = accepted(store, 'keep')
    const target = accepted(store, 'target')
    const before = rowOf(db, target)
    const rowCount = (db.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n
    const decisionsBefore = decisionsOf(db, target).length
    expect(store.candidateBoard().pools.material.items).toHaveLength(2)

    const result = store.discardPooledCandidateByUser(target)
    expect(result).toEqual({ ok: true, code: 'discarded' })
    const after = rowOf(db, target)
    expect(after).toMatchObject({
      status: 'discarded', status_reason: '用户手动删除', status_by: 'user',
      status_at: NOW, updated_at: NOW, gate_session_id: null, gate_claimed_at: null
    })
    for (const key of ['content_hash', 'text', 'title', 'url', 'source_ref', 'source_label', 'pool', 'provider_id', 'score_total', 'validity_kind', 'validity_hours', 'valid_until', 'entered_at', 'created_at']) {
      expect(after[key]).toBe(before[key])
    }
    const decisions = decisionsOf(db, target)
    expect(decisions).toHaveLength(decisionsBefore + 1)
    expect(decisions.at(-1)).toMatchObject({
      kind: 'discard', from_status: 'pooled', to_status: 'discarded', outcome: 'discarded',
      reason: '用户手动删除', decided_by_kind: 'user', decided_by: 'user', decided_at: NOW
    })
    expect((db.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n).toBe(rowCount)
    expect(rowOf(db, keep).status).toBe('pooled')
    const visible = store.candidateBoard().pools.material.items
    expect(visible.map((item) => item.id)).toEqual([keep])
    expect(visible.some((item) => item.id === target)).toBe(false)
    expect(store.discardPooledCandidateByUser(target)).toEqual({ ok: false, code: 'gone' })
    expect(rowOf(db, target)).toEqual(after)
  })

  it('picked → using 不写行；expired / pooled 窗口已过 / 不可写 → expired 不写行', () => {
    const { db, store } = seeded()
    const picked = accepted(store, 'picked')
    db.prepare("update we_media_candidate set status = 'picked', picked_post_id = null where id = ?").run(picked)
    const pickedBefore = rowOf(db, picked)
    expect(store.discardPooledCandidateByUser(picked)).toEqual({ ok: false, code: 'using' })
    expect(rowOf(db, picked)).toEqual(pickedBefore)

    const expired = accepted(store, 'expired')
    db.prepare("update we_media_candidate set status = 'expired' where id = ?").run(expired)
    const expiredBefore = rowOf(db, expired)
    expect(store.discardPooledCandidateByUser(expired)).toEqual({ ok: false, code: 'expired' })
    expect(rowOf(db, expired)).toEqual(expiredBefore)

    const overdue = accepted(store, 'overdue')
    db.prepare('update we_media_candidate set valid_until = ? where id = ?').run(NOW - 1, overdue)
    const overdueBefore = rowOf(db, overdue)
    expect(store.discardPooledCandidateByUser(overdue)).toEqual({ ok: false, code: 'expired' })
    expect(rowOf(db, overdue)).toEqual(overdueBefore)

    const unwritable = accepted(store, 'unwritable')
    db.prepare("update we_media_candidate set can_write = 'unwritable' where id = ?").run(unwritable)
    const unwritableBefore = rowOf(db, unwritable)
    expect(store.discardPooledCandidateByUser(unwritable)).toEqual({ ok: false, code: 'expired' })
    expect(rowOf(db, unwritable)).toEqual(unwritableBefore)
  })

  it('不在池里的任何态与找不到 → gone 不写行；空 id → failed', () => {
    const { db, store } = seeded()
    for (const status of ['gate_failed', 'rejected', 'discarded', 'used'] as const) {
      const id = accepted(store, `gone-${status}`)
      db.prepare('update we_media_candidate set status = ? where id = ?').run(status, id)
      const before = rowOf(db, id)
      const decisionsBefore = decisionsOf(db, id).length
      expect(store.discardPooledCandidateByUser(id)).toEqual({ ok: false, code: 'gone' })
      expect(rowOf(db, id)).toEqual(before)
      expect(decisionsOf(db, id)).toHaveLength(decisionsBefore)
    }
    const submitted = store.submitCandidate({
      pool: 'material', contentKind: 'text', text: '待初判', title: '待初判',
      providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
      sourceKind: 'news', sourceRef: 'news:pending', sourceLabel: 'pending', idempotencyKey: 'key-gone'
    })
    if (!submitted.ok) throw new Error(submitted.detail)
    const pending = submitted.candidate.id
    const pendingBefore = rowOf(db, pending)
    expect(store.discardPooledCandidateByUser(pending)).toEqual({ ok: false, code: 'gone' })
    expect(rowOf(db, pending)).toEqual(pendingBefore)
    expect(store.discardPooledCandidateByUser('cand-missing')).toEqual({ ok: false, code: 'gone' })
    expect(store.discardPooledCandidateByUser('')).toEqual({ ok: false, code: 'failed' })
    expect(store.discardPooledCandidateByUser('   ')).toEqual({ ok: false, code: 'failed' })
    expect(store.discardPooledCandidateByUser(undefined as never)).toEqual({ ok: false, code: 'failed' })
  })
})
