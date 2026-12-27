import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createPublishBoardStore } from './publishBoardStore'

const NOW = 30_000_000_000
const SCORE = { money: 2, figure: 2, drama: 2, timing: 3, evidence: 2, audience: 2 } as const

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(database, () => state.now)
  return { database, store, state }
}

function pooledUnscored(
  database: DatabaseSync,
  store: ReturnType<typeof createPublishBoardStore>,
  state: { now: number },
  key: string,
  text = `候选 ${key}`
): string {
  state.now += 1_000
  const submitted = store.submitCandidate({
    pool: 'material', contentKind: 'text', text,
    providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
    sourceKind: 'analysis', sourceRef: `topic:${key}`, sourceLabel: key, idempotencyKey: `key-${key}`
  })
  if (!submitted.ok) throw new Error(submitted.detail)
  const id = submitted.candidate.id
  store.claimNextPendingGate(`sess-${key}`)
  if (!store.decideCandidate({
    candidateId: id, sessionId: `sess-${key}`, outcome: 'accept', canWrite: 'writable', validityKind: 'none', score: SCORE
  }).ok) throw new Error('decide failed')
  database.prepare(
      `update we_media_candidate
        set score_total = null, score_money = null, score_figure = null, score_drama = null,
            score_audience = null, score_timing = null, score_evidence = null, scored_at = null,
            score_content_hash = null, score_version = null, score_origin = null
      where id = ?`
  ).run(id)
  return id
}

function batchOf(
  database: DatabaseSync,
  store: ReturnType<typeof createPublishBoardStore>,
  ids: readonly string[],
  nowMs: number,
  batchId = 'batch-1'
): void {
  store.createScoreBatch({
    batchId,
    items: ids.map((id) => ({
      candidateId: id,
      contentHash: String((database.prepare('select content_hash from we_media_candidate where id = ?').get(id) as { content_hash: string }).content_hash)
    })),
    createdAt: nowMs,
    expiresAt: nowMs + 30 * 60_000
  })
}

function scoresOf(ids: readonly string[]): Array<{ candidateId: string; score: typeof SCORE }> {
  return ids.map((candidateId) => ({ candidateId, score: SCORE }))
}

describe('§9.13.5 现有池补评分（批次/交分）', () => {
  it('待补评只取 pooled+writable+未过期+可用+缺分/过期分，按入池序；fresh 分/终态不补', () => {
    const { database, store, state } = seeded()
    const a = pooledUnscored(database, store, state, 'a', '一'.repeat(10))
    const b = pooledUnscored(database, store, state, 'b', '二'.repeat(10))
    const fresh = (() => {
      state.now += 1_000
      const sub = store.submitCandidate({
        pool: 'material', contentKind: 'text', text: '有分候选', providerKind: 'agent', providerId: 'zodiac-monkey',
        providerLabel: '申猴', sourceKind: 'analysis', sourceRef: 'topic:fresh', sourceLabel: 'fresh', idempotencyKey: 'key-fresh'
      })
      if (!sub.ok) throw new Error(sub.detail)
      store.claimNextPendingGate('sess-fresh')
      store.decideCandidate({ candidateId: sub.candidate.id, sessionId: 'sess-fresh', outcome: 'accept', canWrite: 'writable', validityKind: 'none', score: SCORE })
      return sub.candidate.id
    })()
    expect(store.pendingScoreCandidates(5, 6_000).map((item) => item.id)).toEqual([a, b])
    expect(store.hasUnscoredCandidates()).toBe(true)
    expect(store.pendingScoreCandidates(1, 6_000).map((item) => item.id)).toEqual([a])
    expect(store.pendingScoreCandidates(5, 15).map((item) => item.id)).toEqual([a])
    expect(store.pendingScoreCandidates(5, 6_000).some((item) => item.id === fresh)).toBe(false)
    database.prepare("update we_media_candidate set status = 'used' where id = ?").run(b)
    expect(store.pendingScoreCandidates(5, 6_000).map((item) => item.id)).toEqual([a])
    database.prepare("update we_media_candidate set valid_until = ? where id = ?").run(NOW, a)
    expect(store.pendingScoreCandidates(5, 6_000)).toEqual([])
    expect(store.hasUnscoredCandidates()).toBe(false)
  })

  it('交分成功：一批一事务写六维+总分+hash+origin=backfill，批次置 used，不改状态/decision', () => {
    const { database, store, state } = seeded()
    const a = pooledUnscored(database, store, state, 'a')
    const b = pooledUnscored(database, store, state, 'b')
    batchOf(database, store, [a, b], state.now)
    const decisions = Number((database.prepare('select count(*) as n from we_media_candidate_decision').get() as { n: number }).n)
    expect(store.scoreCandidatesByBatch({ batchId: 'batch-1', scores: scoresOf([a, b]) }))
      .toEqual({ ok: true, batchId: 'batch-1', scored: 2 })
    for (const id of [a, b]) {
      const row = database.prepare('select * from we_media_candidate where id = ?').get(id) as Record<string, unknown>
      expect(row).toMatchObject({
        status: 'pooled', score_total: 69, score_money: 2, score_figure: 2, score_drama: 2,
        score_timing: 3, score_evidence: 2, score_audience: 2, score_origin: 'backfill',
        score_content_hash: row.content_hash, score_version: 4, scored_at: state.now
      })
    }
    expect(Number((database.prepare('select count(*) as n from we_media_candidate_decision').get() as { n: number }).n)).toBe(decisions)
    expect(Number((database.prepare("select count(*) as n from we_media_candidate_score_batch where used_at is not null").get() as { n: number }).n)).toBe(1)
    expect(store.hasUnscoredCandidates()).toBe(false)
    expect(store.scoreCandidatesByBatch({ batchId: 'batch-1', scores: scoresOf([a, b]) }))
      .toMatchObject({ ok: false, reason: 'batch-used' })
  })

  it('§9.19 picked 正在使用也进入重评：旧版本分待重评，交分后保持 picked/占用不变、来源 recheck', () => {
    const { database, store, state } = seeded()
    const a = pooledUnscored(database, store, state, 'picked')
    database.prepare(
      `update we_media_candidate
          set status = 'picked', picked_post_id = null, picked_by = 'user', picked_at = ?,
              score_total = 40, score_money = 1, score_figure = 1, score_drama = 1,
              score_audience = 2, score_timing = 2, score_evidence = 1, scored_at = ?,
              score_content_hash = content_hash, score_version = 1, score_origin = 'backfill'
        where id = ?`
    ).run(state.now, state.now, a)
    expect(store.pendingScoreCandidates(5, 6_000).map((item) => item.id)).toEqual([a])
    expect(store.hasUnscoredCandidates()).toBe(true)
    const decisions = Number((database.prepare('select count(*) as n from we_media_candidate_decision').get() as { n: number }).n)
    batchOf(database, store, [a], state.now, 'batch-picked')
    expect(store.scoreCandidatesByBatch({ batchId: 'batch-picked', scores: scoresOf([a]) }))
      .toEqual({ ok: true, batchId: 'batch-picked', scored: 1 })
    expect(database.prepare('select status, picked_post_id, picked_by, picked_at, score_version, score_origin, score_total from we_media_candidate where id = ?').get(a))
      .toMatchObject({
        status: 'picked', picked_post_id: null, picked_by: 'user', picked_at: state.now,
        score_version: 4, score_origin: 'recheck', score_total: 69
      })
    expect(Number((database.prepare('select count(*) as n from we_media_candidate_decision').get() as { n: number }).n)).toBe(decisions)
    expect(store.hasUnscoredCandidates()).toBe(false)
  })

  it('整批拒绝：缺/重/外/形状错、批次缺失/过期、内容变、状态变、重复交分均不写部分分', () => {
    const { database, store, state } = seeded()
    const a = pooledUnscored(database, store, state, 'a')
    const b = pooledUnscored(database, store, state, 'b')
    batchOf(database, store, [a, b], state.now)
    expect(store.scoreCandidatesByBatch({ batchId: 'batch-1', scores: [{ candidateId: a, score: SCORE }] }))
      .toMatchObject({ ok: false, reason: 'scores-mismatch' })
    expect(store.scoreCandidatesByBatch({ batchId: 'batch-1', scores: scoresOf([a, a]) }))
      .toMatchObject({ ok: false, reason: 'invalid-shape' })
    expect(store.scoreCandidatesByBatch({ batchId: 'batch-1', scores: [...scoresOf([a, b]), { candidateId: 'extra', score: SCORE }] }))
      .toMatchObject({ ok: false, reason: 'scores-mismatch' })
    expect(store.scoreCandidatesByBatch({ batchId: 'batch-1', scores: [{ candidateId: a, score: { ...SCORE, audience: 9 } }, { candidateId: b, score: SCORE }] }))
      .toMatchObject({ ok: false, reason: 'invalid-shape' })
    expect(store.scoreCandidatesByBatch({ batchId: 'missing', scores: scoresOf([a, b]) }))
      .toMatchObject({ ok: false, reason: 'batch-missing' })
    database.prepare("update we_media_candidate set content_hash = 'changed' where id = ?").run(b)
    expect(store.scoreCandidatesByBatch({ batchId: 'batch-1', scores: scoresOf([a, b]) }))
      .toMatchObject({ ok: false, reason: 'content-changed', detail: b })
    expect((database.prepare('select score_total from we_media_candidate where id = ?').get(a) as { score_total: number | null }).score_total).toBeNull()
    state.now += 31 * 60_000
    expect(store.scoreCandidatesByBatch({ batchId: 'batch-1', scores: scoresOf([a, b]) }))
      .toMatchObject({ ok: false, reason: 'batch-expired' })

    // 状态变化 / 已有 fresh 分
    const { database: db2, store: store2, state: state2 } = seeded()
    const c = pooledUnscored(db2, store2, state2, 'c')
    const d = pooledUnscored(db2, store2, state2, 'd')
    batchOf(db2, store2, [c, d], state2.now, 'batch-2')
    db2.prepare("update we_media_candidate set status = 'used' where id = ?").run(d)
    expect(store2.scoreCandidatesByBatch({ batchId: 'batch-2', scores: scoresOf([c, d]) }))
      .toMatchObject({ ok: false, reason: 'status-changed', detail: d })
    expect((db2.prepare('select score_total from we_media_candidate where id = ?').get(c) as { score_total: number | null }).score_total).toBeNull()

    const { database: db3, store: store3, state: state3 } = seeded()
    const e = pooledUnscored(db3, store3, state3, 'e')
    batchOf(db3, store3, [e], state3.now, 'batch-3')
    db3.prepare("update we_media_candidate set score_total = 50, score_content_hash = content_hash, score_version = 4 where id = ?").run(e)
    expect(store3.scoreCandidatesByBatch({ batchId: 'batch-3', scores: scoresOf([e]) }))
      .toMatchObject({ ok: false, reason: 'score-already-fresh', detail: e })
  })

  it('activeScoreBatch 只认未用未过期；discard 后可用于重建', () => {
    const { database, store, state } = seeded()
    const a = pooledUnscored(database, store, state, 'a')
    expect(store.activeScoreBatch()).toBeUndefined()
    batchOf(database, store, [a], state.now)
    expect(store.activeScoreBatch()).toMatchObject({ batchId: 'batch-1' })
    store.discardScoreBatch('batch-1')
    expect(store.activeScoreBatch()).toBeUndefined()
    store.createScoreBatch({ batchId: 'expired', items: [], createdAt: state.now, expiresAt: state.now - 1 })
    expect(store.activeScoreBatch()).toBeUndefined()
  })

  it('§9.19/§9.33 旧版本分（同内容）算待重评：批次接受、写 version=3 且 origin=recheck；从没分仍 backfill', () => {
    const { database, store, state } = seeded()
    const a = pooledUnscored(database, store, state, 'a')
    batchOf(database, store, [a], state.now, 'batch-v2')
    expect(store.scoreCandidatesByBatch({ batchId: 'batch-v2', scores: scoresOf([a]) }))
      .toEqual({ ok: true, batchId: 'batch-v2', scored: 1 })
    expect(database.prepare('select score_origin, score_version, score_total from we_media_candidate where id = ?').get(a))
      .toMatchObject({ score_origin: 'backfill', score_version: 4, score_total: 69 })
    // 口径代切换到旧版本：原六维/总分保留，但不算 fresh、重新进补评队列。
    database.prepare('update we_media_candidate set score_version = 2 where id = ?').run(a)
    expect(store.hasUnscoredCandidates()).toBe(true)
    expect(store.pendingScoreCandidates(5, 6_000).map((item) => item.id)).toEqual([a])
    batchOf(database, store, [a], state.now, 'batch-recheck')
    expect(store.scoreCandidatesByBatch({ batchId: 'batch-recheck', scores: scoresOf([a]) }))
      .toEqual({ ok: true, batchId: 'batch-recheck', scored: 1 })
    expect(database.prepare('select score_origin, score_version, score_total, score_audience, score_money, score_evidence from we_media_candidate where id = ?').get(a))
      .toMatchObject({ score_origin: 'recheck', score_version: 4, score_total: 69, score_audience: 2, score_money: 2, score_evidence: 2 })
    expect(store.hasUnscoredCandidates()).toBe(false)
  })
})

describe('§9.16 补评可选 timingUntil', () => {
  it('可带 timingUntil 写入；形状错整批拒；缺省 null（走 valid_until 兜底）', () => {
    const { database, store, state } = seeded()
    const a = pooledUnscored(database, store, state, 'a')
    const b = pooledUnscored(database, store, state, 'b')
    batchOf(database, store, [a, b], state.now)
    const timingUntil = state.now + 3_600_000
    expect(store.scoreCandidatesByBatch({
      batchId: 'batch-1',
      scores: [
        { candidateId: a, score: SCORE, timingUntil },
        { candidateId: b, score: SCORE, timingUntil: 'bad' }
      ]
    })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: `${b}:timingUntil` })
    expect(store.hasUnscoredCandidates()).toBe(true)
    expect(store.scoreCandidatesByBatch({
      batchId: 'batch-1',
      scores: [
        { candidateId: a, score: SCORE, timingUntil },
        { candidateId: b, score: SCORE }
      ]
    })).toEqual({ ok: true, batchId: 'batch-1', scored: 2 })
    expect((database.prepare('select score_timing_until from we_media_candidate where id = ?').get(a) as { score_timing_until: number }).score_timing_until)
      .toBe(timingUntil)
    expect((database.prepare('select score_timing_until from we_media_candidate where id = ?').get(b) as { score_timing_until: number | null }).score_timing_until)
      .toBeNull()
  })
})
