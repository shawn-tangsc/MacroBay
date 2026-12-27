import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { currentScoreOf, isScoreFresh, scoreTotalOf, validateScoreDims } from './candidateScore'
import { createPublishBoardStore } from './publishBoardStore'

const NOW = 20_000_000_000
const SCORE = { money: 2, figure: 2, drama: 2, timing: 3, evidence: 2, audience: 2 } as const

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(database, () => state.now)
  return { database, store, state }
}

function submit(store: ReturnType<typeof createPublishBoardStore>, key: string): string {
  const result = store.submitCandidate({
    pool: 'material', contentKind: 'text', text: `候选 ${key}`,
    providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
    sourceKind: 'analysis', sourceRef: `square-hot-topic:${key}`, sourceLabel: key,
    idempotencyKey: `hot-topic:${key}`
  })
  if (!result.ok) throw new Error(result.detail)
  return result.candidate.id
}

function claimed(store: ReturnType<typeof createPublishBoardStore>, key: string): { id: string; session: string } {
  const id = submit(store, key)
  const session = `sess-${key}`
  const claim = store.claimNextPendingGate(session)
  expect(claim?.candidate.id).toBe(id)
  return { id, session }
}

function rowOf(database: DatabaseSync, id: string): Record<string, unknown> {
  return database.prepare('select * from we_media_candidate where id = ?').get(id) as Record<string, unknown>
}

describe('§9.13 候选评分：公式/校验/初评落库/fresh/enrich 清分与重初评', () => {
  it('总分公式四舍五入、0 分有效；六维形状/整数/越界具名拒绝', () => {
    expect(scoreTotalOf({ money: 0, figure: 0, drama: 0, timing: 0, evidence: 0, audience: 0 })).toBe(0)
    expect(scoreTotalOf({ money: 3, figure: 3, drama: 3, timing: 3, evidence: 3, audience: 5 })).toBe(100)
    expect(scoreTotalOf(SCORE)).toBe(69)
    expect(scoreTotalOf({ money: 1, figure: 1, drama: 1, timing: 0, evidence: 1, audience: 3 })).toBe(31)
    // §9.33 时效权重 25：换权重后总分单点重算。
    expect(scoreTotalOf({ money: 2, figure: 2, drama: 2, timing: 3, evidence: 3, audience: 5 })).toBe(78)
    expect(validateScoreDims(SCORE)).toEqual({ ok: true, dims: SCORE })
    expect(validateScoreDims({ ...SCORE, audience: 6 })).toEqual({ ok: false, detail: 'score.audience' })
    expect(validateScoreDims({ ...SCORE, money: 1.5 })).toEqual({ ok: false, detail: 'score.money' })
    expect(validateScoreDims({ ...SCORE, timing: -1 })).toEqual({ ok: false, detail: 'score.timing' })
    const { evidence: _evidence, ...missing } = SCORE
    expect(validateScoreDims(missing)).toEqual({ ok: false, detail: 'score.evidence' })
    expect(validateScoreDims({ ...SCORE, hook: 2 })).toEqual({ ok: false, detail: 'score.hook' })
    expect(validateScoreDims(null)).toEqual({ ok: false, detail: 'score' })
  })

  it('accept/reject 必填合法六维：缺分/越界 invalid-shape 不改状态、不耗会话；failed 不打分', () => {
    const { database, store } = seeded()
    const { id, session } = claimed(store, 's1')
    expect(store.decideCandidate({
      candidateId: id, sessionId: session, outcome: 'accept', canWrite: 'writable', validityKind: 'none'
    })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'score' })
    expect(store.decideCandidate({
      candidateId: id, sessionId: session, outcome: 'accept', canWrite: 'writable', validityKind: 'none', score: { ...SCORE, money: 4 }
    })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'score.money' })
    expect(store.candidateDetail(id)).toMatchObject({ status: 'pending_gate', scoreFresh: false })
    expect(rowOf(database, id)).toMatchObject({ gate_session_id: session, score_total: null })
    expect(store.decideCandidate({
      candidateId: id, sessionId: session, outcome: 'accept', canWrite: 'writable', validityKind: 'none', score: SCORE
    })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    expect(rowOf(database, id)).toMatchObject({
      score_total: 69, score_money: 2, score_figure: 2, score_drama: 2, score_audience: 2, score_timing: 3,
      score_evidence: 2, score_content_hash: rowOf(database, id).content_hash,
      score_version: 4, score_origin: 'gate', scored_at: NOW
    })
    expect(store.candidateDetail(id)).toMatchObject({
      scoreFresh: true,
      score: { total: 69, money: 2, figure: 2, drama: 2, timing: 3, evidence: 2, audience: 2, origin: 'gate', scoredAt: NOW }
    })
    expect(store.candidateDetail(id)?.recentDecision).toMatchObject({
      kind: 'gate', outcome: 'accept', scoreTotal: 69, scoreDims: SCORE
    })
    expect(store.candidateBoard().pools.material.items.find((row) => row.id === id)?.score).toBe(69)

    const rejected = claimed(store, 's2')
    expect(store.decideCandidate({
      candidateId: rejected.id, sessionId: rejected.session, outcome: 'reject', canWrite: 'unwritable', validityKind: 'none',
      reason: '不写', score: { money: 0, figure: 0, drama: 0, timing: 0, evidence: 0, audience: 0 }
    })).toEqual({ ok: true, status: 'rejected' })
    expect(rowOf(database, rejected.id)).toMatchObject({ score_total: 0, score_origin: 'gate' })
    expect(store.candidateDetail(rejected.id)).toMatchObject({
      status: 'rejected', scoreFresh: true, score: { total: 0 }
    })
    expect(store.candidateBoard().pools.material.items.some((row) => row.id === rejected.id)).toBe(false)

    const failed = claimed(store, 's3')
    expect(store.decideCandidate({
      candidateId: failed.id, sessionId: failed.session, outcome: 'failed', reason: '读不到', score: { bogus: true }
    })).toEqual({ ok: true, status: 'gate_failed' })
    expect(rowOf(database, failed.id)).toMatchObject({
      score_total: null, score_money: null, score_content_hash: null, score_origin: null
    })
    expect(store.candidateDetail(failed.id)?.recentDecision).toMatchObject({ kind: 'gate', outcome: 'failed' })
    expect(store.candidateDetail(failed.id)?.recentDecision?.scoreTotal).toBeUndefined()
  })

  it('只认 fresh 分：content_hash 变了旧分不出现、卡片未评分；enrich 规则按状态清分/排队', () => {
    const { database, store, state } = seeded()
    const { id, session } = claimed(store, 'fresh')
    expect(store.decideCandidate({
      candidateId: id, sessionId: session, outcome: 'accept', canWrite: 'writable', validityKind: 'none', score: SCORE
    })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    database.prepare("update we_media_candidate set content_hash = 'changed-hash' where id = ?").run(id)
    expect(store.candidateDetail(id)).toMatchObject({ scoreFresh: false })
    expect(store.candidateDetail(id)?.score).toBeUndefined()
    expect(store.candidateBoard().pools.material.items.find((row) => row.id === id)?.score).toBeUndefined()

    // 恢复 fresh，模拟池内候选内容变更（enrich）：清分 + pooled→pending_gate + recheck/requeue。
    database.prepare('update we_media_candidate set content_hash = score_content_hash where id = ?').run(id)
    expect(store.candidateDetail(id)?.scoreFresh).toBe(true)
    state.now = NOW + 1_000
    expect(store.enrichCandidate({ idempotencyKey: 'hot-topic:fresh', text: '热点新解读' })).toEqual({
      ok: true, id, updated: true, requeued: true
    })
    expect(rowOf(database, id)).toMatchObject({
      status: 'pending_gate', text: '热点新解读', score_total: null, score_money: null,
      score_content_hash: null, score_origin: null, valid_until: null, gate_session_id: null
    })
    expect(store.candidateDetail(id)?.recentDecision).toMatchObject({
      kind: 'recheck', fromStatus: 'pooled', toStatus: 'pending_gate', outcome: 'content-updated', decidedBy: 'candidate-enrich'
    })
    expect(store.candidateBoard().pools.material.items.some((row) => row.id === id)).toBe(false)
  })

  it('enrich：在途 pending_gate 暂不补写（下轮再试）；无会话 pending_gate 改内容并清分，不排队不写 recheck', () => {
    const { database, store, state } = seeded()
    const inflight = claimed(store, 'inflight')
    database.prepare("update we_media_candidate set score_total = 50, score_content_hash = content_hash, score_version = 3 where id = ?").run(inflight.id)
    expect(store.enrichCandidate({ idempotencyKey: 'hot-topic:inflight', text: '新内容' })).toMatchObject({
      ok: false, reason: 'not-enrichable', currentStatus: 'pending_gate', detail: 'gate-in-flight'
    })
    expect(rowOf(database, inflight.id)).toMatchObject({ text: '候选 inflight', score_total: 50 })
    expect((database.prepare('select count(*) as n from we_media_candidate_decision where candidate_id = ?').get(inflight.id) as { n: number }).n).toBe(1)

    const idle = claimed(store, 'idle')
    database.prepare("update we_media_candidate set gate_session_id = null, score_total = 50, score_content_hash = content_hash, score_version = 3 where id = ?").run(idle.id)
    state.now = NOW + 2_000
    expect(store.enrichCandidate({ idempotencyKey: 'hot-topic:idle', text: '无会话新内容' })).toEqual({
      ok: true, id: idle.id, updated: true
    })
    expect(rowOf(database, idle.id)).toMatchObject({
      status: 'pending_gate', text: '无会话新内容', score_total: null, score_content_hash: null
    })
    expect((database.prepare('select count(*) as n from we_media_candidate_decision where candidate_id = ?').get(idle.id) as { n: number }).n).toBe(1)
  })

  it('旧库迁移只加评分列/批次表：旧行 score 保持 null（未评分不补 0）', () => {
    const database = new DatabaseSync(':memory:')
    database.exec(`create table we_media_candidate (
      id text primary key, pool text not null, content_kind text not null, text text not null default '',
      url text, image_ref text, image_state text not null default 'none', image_error text, title text,
      source_kind text not null, source_ref text, source_label text, source_published_at integer, user_request text,
      provider_kind text not null, provider_id text not null, provider_label text not null, event_at integer,
      entered_at integer not null, created_at integer not null, updated_at integer not null,
      status text not null, status_reason text, status_by text, status_at integer,
      can_write text not null default 'writable', validity_kind text not null default 'none', validity_hours integer,
      valid_until integer, validity_reason text, judged_at integer, expired_at integer, picked_post_id text,
      picked_by text, picked_at integer, used_at integer, gate_session_id text, gate_claimed_at integer,
      gate_attempts integer not null default 0, gate_last_error text, gate_last_attempt_at integer,
      idempotency_key text, content_hash text not null
    )`)
    database.prepare(`insert into we_media_candidate (
      id, pool, content_kind, text, source_kind, provider_kind, provider_id, provider_label,
      entered_at, created_at, updated_at, status, can_write, validity_kind, gate_attempts, content_hash
    ) values ('old-1','material','text','旧候选','unknown','agent','monkey','申猴',1,1,1,'pooled','writable','none',0,'h1')`).run()
    const store = createPublishBoardStore(database, () => NOW)
    const columns = (database.prepare('pragma table_info(we_media_candidate)').all() as Array<{ name: string }>).map((c) => c.name)
    expect(columns).toContain('score_total')
    expect(columns).toContain('score_origin')
    expect((database.prepare('pragma table_info(we_media_candidate_decision)').all() as Array<{ name: string }>).map((c) => c.name))
      .toContain('score_dims_json')
    expect((database.prepare("select name from sqlite_master where type='table' and name='we_media_candidate_score_batch'").get() as { name?: string } | undefined)?.name)
      .toBe('we_media_candidate_score_batch')
    expect(store.candidateDetail('old-1')).toMatchObject({ status: 'pooled', scoreFresh: false })
    expect(store.candidateDetail('old-1')?.score).toBeUndefined()
    expect(store.candidateBoard().pools.material.items.find((row) => row.id === 'old-1')?.score).toBeUndefined()
  })

  it('§9.19 评分版本旧的分不算 fresh：卡面/详情/排序都不用它，原值保留；加版本后恢复', () => {
    const { database, store } = seeded()
    const { id, session } = claimed(store, 'version')
    expect(store.decideCandidate({
      candidateId: id, sessionId: session, outcome: 'accept', canWrite: 'writable', validityKind: 'none', score: SCORE
    })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    database.prepare('update we_media_candidate set score_version = 2 where id = ?').run(id)
    expect(store.candidateDetail(id)).toMatchObject({ scoreFresh: false })
    expect(store.candidateDetail(id)?.score).toBeUndefined()
    expect(store.candidateBoard().pools.material.items.find((row) => row.id === id)?.score).toBeUndefined()
    expect(rowOf(database, id)).toMatchObject({ score_total: 69, score_version: 2 })
    expect(store.pendingScoreCandidates(5, 6_000).map((item) => item.id)).toContain(id)
    database.prepare('update we_media_candidate set score_version = 4 where id = ?').run(id)
    expect(store.candidateDetail(id)).toMatchObject({ scoreFresh: true })
    expect(store.candidateDetail(id)?.score).toMatchObject({ total: 69 })
  })
})


describe('§9.16 当前分：五维静态 + 时效与势能按当时事实折算', () => {
  const baseRow = (overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> => ({
    content_hash: 'h1', score_content_hash: 'h1', score_total: 69, score_version: 4,
    score_money: 2, score_figure: 2, score_drama: 2, score_audience: 2, score_timing: 3, score_evidence: 2,
    score_timing_until: null, valid_until: null, source_ref: 'topic:x',
    ...overrides
  })
  const board = (overrides: Readonly<Record<string, unknown>> = {}) => ({
    state: 'available' as const, capturedAt: '2026-12-25T00:00:00.000Z', stale: false,
    items: [{ slug: 'slug-a', topicTag: '#a', topicUrl: 'https://x/a', rank: 1 }],
    ...overrides
  })

  it('窗口未到/无窗口：保持初评档，当前总分等于静态分；0 分有效', () => {
    expect(currentScoreOf(baseRow(), NOW)).toMatchObject({
      total: 69, timingBase: 3, timingUntil: null, timingState: 'static', dims: { timing: 3 }
    })
    expect(currentScoreOf(baseRow({ score_timing_until: NOW + 1 }), NOW)).toMatchObject({ total: 69, timingState: 'static' })
    const zero = currentScoreOf(baseRow({
      score_total: 0, score_money: 0, score_figure: 0, score_drama: 0, score_audience: 0, score_timing: 0, score_evidence: 0
    }), NOW)
    expect(zero).toMatchObject({ total: 0, timingState: 'static' })
    expect(zero).toBeDefined()
  })

  it('时效窗口到期 → 当前时效 0、总分按同一公式下降；仍算 fresh（不是未评分）', () => {
    const row = baseRow({ score_timing_until: NOW - 1 })
    expect(isScoreFresh(row)).toBe(true)
    expect(currentScoreOf(row, NOW)).toMatchObject({
      total: 54, timingBase: 3, timingUntil: NOW - 1, timingState: 'window-expired', dims: { timing: 0 }
    })
  })

  it('旧行无 score_timing_until → 用 valid_until 兜底；两者都空不折算', () => {
    expect(currentScoreOf(baseRow({ valid_until: NOW - 1 }), NOW)).toMatchObject({
      total: 54, timingUntil: NOW - 1, timingState: 'window-expired'
    })
    expect(currentScoreOf(baseRow({ valid_until: NOW + 1 }), NOW)).toMatchObject({ total: 69, timingState: 'static' })
    expect(currentScoreOf(baseRow(), NOW)).toMatchObject({ timingUntil: null, total: 69 })
  })

  it('热点候选：榜可核且在榜保持初评档（不加分）；掉榜归 0；榜不可核/空/stale/未提供保持初评档', () => {
    const hot = baseRow({ source_ref: 'square-hot-topic:slug-a' })
    expect(currentScoreOf(hot, NOW, board())).toMatchObject({ total: 69, timingState: 'held' })
    expect(currentScoreOf(hot, NOW, board({ items: [{ slug: 'slug-b', topicTag: '#b', topicUrl: 'https://x/b', rank: 1 }] })))
      .toMatchObject({ total: 54, timingState: 'off-board', dims: { timing: 0 } })
    expect(currentScoreOf(hot, NOW, board({ stale: true }))).toMatchObject({ total: 69, timingState: 'unchecked' })
    expect(currentScoreOf(hot, NOW, { state: 'empty', cause: 'not-captured' })).toMatchObject({ total: 69, timingState: 'unchecked' })
    expect(currentScoreOf(hot, NOW, { state: 'unavailable', reason: 'db' })).toMatchObject({ total: 69, timingState: 'unchecked' })
    expect(currentScoreOf(hot, NOW)).toMatchObject({ total: 69, timingState: 'unchecked' })
    // 窗口到期优先于榜状态。
    expect(currentScoreOf(baseRow({ source_ref: 'square-hot-topic:slug-a', score_timing_until: NOW - 1 }), NOW, board()))
      .toMatchObject({ total: 54, timingState: 'window-expired' })
  })

  it('不 fresh（内容 hash 变/无分）→ undefined（未评分，不编 0）', () => {
    expect(currentScoreOf(baseRow({ content_hash: 'changed' }), NOW)).toBeUndefined()
    expect(currentScoreOf(baseRow({ score_total: null }), NOW)).toBeUndefined()
  })
})

describe('§9.33 当前分随时间衰减（按剩余有效期降档）', () => {
  const HOUR = 3_600_000
  const decayBase = (overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> => ({
    content_hash: 'h1', score_content_hash: 'h1', score_total: 69, score_version: 4,
    score_money: 2, score_figure: 2, score_drama: 2, score_audience: 2, score_timing: 3, score_evidence: 2,
    score_timing_until: null, valid_until: null, source_ref: 'topic:x',
    ...overrides
  })
  const board = (overrides: Readonly<Record<string, unknown>> = {}) => ({
    state: 'available' as const, capturedAt: '2026-12-25T00:00:00.000Z', stale: false,
    items: [{ slug: 'slug-a', topicTag: '#a', topicUrl: 'https://x/a', rank: 1 }],
    ...overrides
  })
  const decayRow = (overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> => decayBase({
    score_timing_until: NOW + 10 * HOUR,
    valid_until: NOW + 10 * HOUR,
    source_published_at: NOW - 10 * HOUR,
    validity_kind: 'duration',
    validity_hours: 20,
    ...overrides
  })

  it('剩余比例 >1/2 保持；1/4–1/2 降 1 档；<1/4 归 0（按新公式重算）', () => {
    expect(currentScoreOf(decayRow({ source_published_at: NOW - 5 * HOUR, score_timing_until: NOW + 15 * HOUR, valid_until: NOW + 15 * HOUR }), NOW))
      .toMatchObject({ total: 69, timingBase: 3, timingState: 'static', dims: { timing: 3 } })
    expect(currentScoreOf(decayRow({ source_published_at: NOW - 10 * HOUR }), NOW))
      .toMatchObject({ total: 64, timingBase: 3, timingState: 'decayed', dims: { timing: 2 } })
    expect(currentScoreOf(decayRow({ source_published_at: NOW - 15 * HOUR, score_timing_until: NOW + 5 * HOUR, valid_until: NOW + 5 * HOUR }), NOW))
      .toMatchObject({ total: 64, timingBase: 3, timingState: 'decayed', dims: { timing: 2 } })
    expect(currentScoreOf(decayRow({ source_published_at: NOW - 18 * HOUR, score_timing_until: NOW + 2 * HOUR, valid_until: NOW + 2 * HOUR }), NOW))
      .toMatchObject({ total: 54, timingBase: 3, timingState: 'decayed', dims: { timing: 0 } })
  })

  it('起算时刻用事件/来源发布时刻（不是入池/初评时刻）；事件时刻优先', () => {
    // 入池/初评看似刚发生，但来源发布已过 18h、剩余 2h/20h = 10% → 归 0。
    expect(currentScoreOf(decayRow({ entered_at: NOW - HOUR, source_published_at: NOW - 18 * HOUR, score_timing_until: NOW + 2 * HOUR, valid_until: NOW + 2 * HOUR }), NOW))
      .toMatchObject({ total: 54, timingState: 'decayed', dims: { timing: 0 } })
    // event_at 优先于 source_published_at。
    expect(currentScoreOf(decayRow({ event_at: NOW - 18 * HOUR, source_published_at: NOW - HOUR, score_timing_until: NOW + 2 * HOUR, valid_until: NOW + 2 * HOUR }), NOW))
      .toMatchObject({ total: 54, timingState: 'decayed', dims: { timing: 0 } })
  })

  it('总窗口 ≤0 归 0；无起算时刻不编造、不额外衰减；热点掉榜仍归 0、榜不可核仍按剩余比例衰减', () => {
    expect(currentScoreOf(decayRow({ source_published_at: NOW + 2 * HOUR, score_timing_until: NOW + HOUR, valid_until: NOW + HOUR }), NOW))
      .toMatchObject({ total: 54, dims: { timing: 0 } })
    // 没有事件/发布时刻也没有可推窗口：不额外衰减（保持初评档）。
    expect(currentScoreOf(decayBase({ valid_until: NOW + 10 * HOUR, score_timing_until: NOW + 10 * HOUR }), NOW))
      .toMatchObject({ total: 69, timingState: 'static', dims: { timing: 3 } })
    const hot = decayRow({ source_ref: 'square-hot-topic:slug-a', source_published_at: NOW - 18 * HOUR, score_timing_until: NOW + 2 * HOUR, valid_until: NOW + 2 * HOUR })
    expect(currentScoreOf(hot, NOW, board())).toMatchObject({ total: 54, timingState: 'decayed', dims: { timing: 0 } })
    expect(currentScoreOf(hot, NOW, board({ items: [{ slug: 'slug-b', topicTag: '#b', topicUrl: 'https://x/b', rank: 1 }] })))
      .toMatchObject({ total: 54, timingState: 'off-board', dims: { timing: 0 } })
    expect(currentScoreOf(hot, NOW, board({ stale: true }))).toMatchObject({ total: 54, timingState: 'decayed', dims: { timing: 0 } })
  })
})

describe('§9.16 timingUntil 可选写入与 decision 快照', () => {
  it('accept 带 timingUntil → 写 score_timing_until 与 decision 快照；形状错拒绝；failed 忽略', () => {
    const { database, store } = seeded()
    const { id, session } = claimed(store, 'tu1')
    const timingUntil = NOW + 3_600_000
    expect(store.decideCandidate({
      candidateId: id, sessionId: session, outcome: 'accept', canWrite: 'writable', validityKind: 'none',
      score: SCORE, timingUntil: 'bad' as never
    })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'timingUntil' })
    expect(rowOf(database, id).score_total).toBeNull()
    expect(store.decideCandidate({
      candidateId: id, sessionId: session, outcome: 'accept', canWrite: 'writable', validityKind: 'none',
      score: SCORE, timingUntil
    })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    expect(rowOf(database, id)).toMatchObject({ score_timing_until: timingUntil })
    const decision = database.prepare(
      'select score_timing_until, score_dims_json from we_media_candidate_decision where candidate_id = ? order by id desc limit 1'
    ).get(id) as { score_timing_until: number; score_dims_json: string }
    expect(decision.score_timing_until).toBe(timingUntil)
    expect(JSON.parse(decision.score_dims_json)).toEqual(SCORE)
    expect(store.candidateDetail(id)?.score).toMatchObject({
      timingBase: 3, timingUntil, timingState: 'unchecked'
    })

    const failed = claimed(store, 'tu2')
    expect(store.decideCandidate({
      candidateId: failed.id, sessionId: failed.session, outcome: 'failed', reason: '读不到', timingUntil: 'bad' as never
    })).toEqual({ ok: true, status: 'gate_failed' })
    expect(rowOf(database, failed.id).score_timing_until).toBeNull()
  })
})

describe('§9.57 酉鸡 1 小时短打：有效期内不因剩余窗口二次衰减，到期归 0', () => {
  const NOW = 1_800_000_000_000
  const HOUR = 3_600_000
  const MIN = 60_000
  const roosterRow = (overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> => ({
    pool: 'view', provider_id: 'zodiac-rooster', source_ref: 'analysis-run:run-rooster',
    content_hash: 'h1', score_content_hash: 'h1', score_total: 69, score_version: 4,
    score_money: 2, score_figure: 2, score_drama: 2, score_audience: 2, score_timing: 3, score_evidence: 2,
    score_timing_until: NOW + 60 * MIN, valid_until: NOW + 60 * MIN, source_published_at: NOW,
    validity_kind: 'duration', validity_hours: 1,
    ...overrides
  })
  it('酉鸡 1h 内剩余 30/15 分钟仍保持 base timing；到点 timing=0；旧酉鸡 8h 仍按比例衰减', () => {
    expect(currentScoreOf(roosterRow(), NOW + 30 * MIN)).toMatchObject({ total: 69, timingBase: 3, dims: { timing: 3 }, timingState: 'static' })
    expect(currentScoreOf(roosterRow(), NOW + 45 * MIN)).toMatchObject({ total: 69, timingBase: 3, dims: { timing: 3 }, timingState: 'static' })
    expect(currentScoreOf(roosterRow(), NOW + 60 * MIN)).toMatchObject({ dims: { timing: 0 }, timingState: 'window-expired' })
    // 旧酉鸡（已存窗口 8h）不算短打：剩余 1.5h/8h < 1/4 → 衰减归 0。
    const old = roosterRow({ validity_hours: 8, valid_until: NOW + 8 * HOUR, score_timing_until: NOW + 8 * HOUR })
    expect(currentScoreOf(old, NOW + 6.5 * HOUR)).toMatchObject({ timingState: 'decayed', dims: { timing: 0 } })
    // 非酉鸡 1h 普通候选仍按原规则衰减（标准 12h 上限不会被截 1h；此处直接构造 1h 行验证规则只认酉鸡）。
    const other = roosterRow({ provider_id: 'zodiac-dog', source_ref: 'analysis-run:x' })
    expect(currentScoreOf(other, NOW + 45 * MIN)).toMatchObject({ timingState: 'decayed', dims: { timing: 2 }, total: 64 })
  })
})
