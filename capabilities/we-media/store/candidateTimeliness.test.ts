import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createPublishBoardStore } from './publishBoardStore'
import { RELEASED_ACTUAL_WINDOW_MS, type TimelinessBatchCandidate } from './candidateTimeliness'
import { selectAutoPickCandidates } from './candidateAutoPick'

const NOW = 60_000_000_000
const HOUR = 3_600_000
const SCORE = { money: 2, figure: 2, drama: 2, timing: 3, evidence: 2, audience: 2 } as const

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(database, () => state.now)
  return { database, store, state }
}

function pending(
  store: ReturnType<typeof createPublishBoardStore>,
  state: { now: number },
  key: string,
  overrides: Readonly<Record<string, unknown>> = {}
): { id: string; session: string } {
  state.now += 1_000
  const submitted = store.submitCandidate({
    pool: 'material', contentKind: 'text', text: `候选 ${key}`,
    providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
    sourceKind: 'analysis', sourceRef: `topic:${key}`, sourceLabel: key, idempotencyKey: `key-${key}`,
    ...overrides
  })
  if (!submitted.ok) throw new Error(submitted.detail)
  const session = `sess-${key}`
  const claimed = store.claimNextPendingGate(session)
  expect(claimed?.candidate.id).toBe(submitted.candidate.id)
  return { id: submitted.candidate.id, session }
}

function rowOf(database: DatabaseSync, id: string): Record<string, unknown> {
  return database.prepare('select * from we_media_candidate where id = ?').get(id) as Record<string, unknown>
}

describe('§9.33 duration 有效期从事件/发布时间起算（普通默认 12h）', () => {
  it('锚定来源发布/事件时刻，不从初评时刻重给；已过期 accept 拒绝', () => {
    const { database, store, state } = seeded()
    const viaPub = pending(store, state, 'dur-pub', { sourcePublishedAt: NOW - 8 * HOUR })
    expect(store.decideCandidate({
      candidateId: viaPub.id, sessionId: viaPub.session, outcome: 'accept', canWrite: 'writable',
      validityKind: 'duration', validityHours: 12, score: SCORE
    })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    expect(rowOf(database, viaPub.id)).toMatchObject({
      validity_kind: 'duration', validity_hours: 12, valid_until: NOW + 4 * HOUR
    })

    const viaEvent = pending(store, state, 'dur-event', { sourcePublishedAt: NOW - 2 * HOUR, eventAt: NOW - 9 * HOUR })
    expect(store.decideCandidate({
      candidateId: viaEvent.id, sessionId: viaEvent.session, outcome: 'accept', canWrite: 'writable',
      validityKind: 'duration', validityHours: 12, score: SCORE
    })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    expect(rowOf(database, viaEvent.id)).toMatchObject({ valid_until: NOW + 3 * HOUR })

    const old = pending(store, state, 'dur-old', { sourcePublishedAt: NOW - 13 * HOUR })
    expect(store.decideCandidate({
      candidateId: old.id, sessionId: old.session, outcome: 'accept', canWrite: 'writable',
      validityKind: 'duration', validityHours: 12, score: SCORE
    })).toMatchObject({ ok: false, reason: 'timeliness-expired', detail: 'validity-window-passed' })
    expect(rowOf(database, old.id)).toMatchObject({ status: 'pending_gate' })
  })
})

describe('§9.17 decide：已公布实际值 3 小时硬上限与时效声明', () => {
  it('released-actual accept 窗口内：归一为公布+3h 到期、timingUntil 压到 deadline、写列与 decision 快照', () => {
    const { database, store } = seeded()
    const { id, session } = pending(store, { now: NOW }, 'tu-ok')
    const anchor = NOW - HOUR
    const deadline = anchor + RELEASED_ACTUAL_WINDOW_MS
    const later = deadline + 5 * HOUR
    expect(store.decideCandidate({
      candidateId: id, sessionId: session, outcome: 'accept', canWrite: 'writable',
      validityKind: 'duration', validityHours: 48, score: SCORE,
      timingUntil: later, timelinessKind: 'released-actual', timelinessAnchorAt: new Date(anchor).toISOString()
    })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    expect(rowOf(database, id)).toMatchObject({
      status: 'pooled', validity_kind: 'until_next_release', validity_hours: null, valid_until: deadline,
      score_timing_until: deadline, timeliness_kind: 'released-actual', timeliness_anchor_at: anchor,
      score_total: 69, score_timing: 3
    })
    const decision = database.prepare(
      'select * from we_media_candidate_decision where candidate_id = ? order by id desc limit 1'
    ).get(id) as Record<string, unknown>
    expect(decision).toMatchObject({
      kind: 'gate', valid_until: deadline, score_timing_until: deadline,
      timeliness_kind: 'released-actual', timeliness_anchor_at: anchor
    })
    expect(store.candidateDetail(id)).toMatchObject({
      timelinessKind: 'released-actual', timelinessAnchorAt: anchor,
      score: { timingUntil: deadline, timingBase: 3 }
    })
  })

  it('released-actual accept 更早的 timingUntil 保留（只压晚的）；超 3h → timeliness-expired 不改状态不耗会话', () => {
    const { database, store } = seeded()
    const { id, session } = pending(store, { now: NOW }, 'tu-early')
    const anchor = NOW - HOUR
    const deadline = anchor + RELEASED_ACTUAL_WINDOW_MS
    const earlier = anchor + HOUR
    expect(store.decideCandidate({
      candidateId: id, sessionId: session, outcome: 'accept', canWrite: 'writable', validityKind: 'none',
      score: SCORE, timingUntil: earlier, timelinessKind: 'released-actual', timelinessAnchorAt: anchor
    })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    expect(rowOf(database, id)).toMatchObject({
      valid_until: deadline, score_timing_until: earlier
    })

    const stale = pending(store, { now: NOW }, 'tu-stale')
    const oldAnchor = NOW - 4 * HOUR
    expect(store.decideCandidate({
      candidateId: stale.id, sessionId: stale.session, outcome: 'accept', canWrite: 'writable', validityKind: 'none',
      score: SCORE, timelinessKind: 'released-actual', timelinessAnchorAt: oldAnchor
    })).toEqual({ ok: false, reason: 'timeliness-expired', detail: 'released-actual-window-passed' })
    expect(rowOf(database, stale.id)).toMatchObject({
      status: 'pending_gate', gate_session_id: stale.session, score_total: null,
      timeliness_kind: null, timeliness_anchor_at: null
    })
    expect(Number((database.prepare(
      "select count(*) as n from we_media_candidate_decision where candidate_id = ? and kind = 'gate'"
    ).get(stale.id) as { n: number }).n)).toBe(0)
  })

  it('缺 anchor / 非法 kind → invalid-shape 不改状态不耗会话；standard 截到 12h；reject 留痕；failed 忽略', () => {
    const { database, store } = seeded()
    const missing = pending(store, { now: NOW }, 'tu-missing')
    expect(store.decideCandidate({
      candidateId: missing.id, sessionId: missing.session, outcome: 'accept', canWrite: 'writable', validityKind: 'none',
      score: SCORE, timelinessKind: 'released-actual'
    })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'timelinessAnchorAt' })
    expect(store.decideCandidate({
      candidateId: missing.id, sessionId: missing.session, outcome: 'accept', canWrite: 'writable', validityKind: 'none',
      score: SCORE, timelinessKind: 'bogus'
    })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'timelinessKind' })
    expect(rowOf(database, missing.id)).toMatchObject({ status: 'pending_gate', gate_session_id: missing.session })

    const standard = pending(store, { now: NOW }, 'tu-standard')
    expect(store.decideCandidate({
      candidateId: standard.id, sessionId: standard.session, outcome: 'accept', canWrite: 'writable',
      validityKind: 'duration', validityHours: 24, score: SCORE, timingUntil: NOW + 2 * HOUR
    })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    expect(rowOf(database, standard.id)).toMatchObject({
      validity_kind: 'duration', validity_hours: 12, valid_until: NOW + 12 * HOUR,
      score_timing_until: NOW + 2 * HOUR, timeliness_kind: 'standard', timeliness_anchor_at: null
    })

    const reject = pending(store, { now: NOW }, 'tu-reject')
    expect(store.decideCandidate({
      candidateId: reject.id, sessionId: reject.session, outcome: 'reject', canWrite: 'unwritable', validityKind: 'none',
      reason: '已公布实际值超过 3 小时', score: SCORE,
      timelinessKind: 'released-actual', timelinessAnchorAt: NOW - 4 * HOUR
    })).toEqual({ ok: true, status: 'rejected' })
    expect(rowOf(database, reject.id)).toMatchObject({
      status: 'rejected', timeliness_kind: 'released-actual', timeliness_anchor_at: NOW - 4 * HOUR
    })

    const failed = pending(store, { now: NOW }, 'tu-failed')
    expect(store.decideCandidate({
      candidateId: failed.id, sessionId: failed.session, outcome: 'failed', reason: '读不到',
      timelinessKind: 'bogus', timelinessAnchorAt: 'bad'
    })).toEqual({ ok: true, status: 'gate_failed' })
    expect(rowOf(database, failed.id)).toMatchObject({ timeliness_kind: null, timeliness_anchor_at: null })
  })
})

function batchOf(
  database: DatabaseSync,
  store: ReturnType<typeof createPublishBoardStore>,
  ids: readonly string[],
  nowMs: number,
  batchId = 'timeliness-1'
): void {
  const items: TimelinessBatchCandidate[] = ids.map((id) => ({
    candidateId: id,
    contentHash: String((database.prepare('select content_hash from we_media_candidate where id = ?').get(id) as { content_hash: string }).content_hash)
  }))
  store.createTimelinessBatch({ batchId, items, createdAt: nowMs, expiresAt: nowMs + 30 * 60_000 })
}

function pooled(store: ReturnType<typeof createPublishBoardStore>, state: { now: number }, key: string, overrides: Readonly<Record<string, unknown>> = {}): string {
  const { id, session } = pending(store, state, key, overrides)
  expect(store.decideCandidate({
    candidateId: id, sessionId: session, outcome: 'accept', canWrite: 'writable', validityKind: 'none', score: SCORE
  })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
  return id
}

describe('§9.17 现有池一次性时效复评', () => {
  it('待复评只取 pooled+writable+未过期+未复评，按最老事件/来源/入池先审；有上限', () => {
    const { database, store, state } = seeded()
    const late = pooled(store, state, 'late', { eventAt: NOW - 1 * HOUR })
    const old = pooled(store, state, 'old', { eventAt: NOW - 10 * HOUR })
    const mid = pooled(store, state, 'mid', { sourcePublishedAt: NOW - 5 * HOUR })
    const reviewed = pooled(store, state, 'reviewed')
    database.prepare('update we_media_candidate set timeliness_reviewed_at = ? where id = ?').run(NOW, reviewed)
    expect(store.pendingTimelinessCandidates().map((item) => item.id)).toEqual([old, mid, late])
    expect(store.pendingTimelinessCandidates(2).map((item) => item.id)).toEqual([old, mid])
    expect(store.hasPendingTimelinessCandidates()).toBe(true)
    expect(store.activeTimelinessBatch()).toBeUndefined()
  })

  it('expire 离池留痕；keep 只收紧 validUntil/timingUntil 且分数不改；整批一事务写', () => {
    const { database, store, state } = seeded()
    const expireId = pooled(store, state, 'expire-me')
    const keepId = pooled(store, state, 'keep-me')
    const before = rowOf(database, keepId)
    batchOf(database, store, [expireId, keepId], state.now)
    const tightenedValid = NOW + 2 * HOUR
    const tightenedTiming = NOW + HOUR
    expect(store.reviewCandidatesByBatch({
      batchId: 'timeliness-1',
      verdicts: [
        { candidateId: expireId, action: 'expire', reason: '已公布实际值超过 3 小时' },
        { candidateId: keepId, action: 'keep', validUntil: tightenedValid, timingUntil: tightenedTiming, reason: '窗口内压到公布+3h' }
      ]
    })).toEqual({ ok: true, batchId: 'timeliness-1', expired: 1, kept: 1 })
    expect(rowOf(database, expireId)).toMatchObject({
      status: 'expired', expired_at: state.now, timeliness_reviewed_at: state.now
    })
    const expiredDecision = database.prepare(
      'select * from we_media_candidate_decision where candidate_id = ? order by id desc limit 1'
    ).get(expireId) as Record<string, unknown>
    expect(expiredDecision).toMatchObject({
      kind: 'expire', from_status: 'pooled', to_status: 'expired', outcome: 'expired',
      reason: 'timeliness-review: 已公布实际值超过 3 小时', decided_by_kind: 'agent', decided_by: 'zodiac-snake'
    })
    expect(rowOf(database, keepId)).toMatchObject({
      status: 'pooled', validity_kind: 'until_next_release', validity_hours: null, valid_until: tightenedValid,
      score_timing_until: tightenedTiming, timeliness_reviewed_at: state.now,
      score_total: before.score_total, score_timing: before.score_timing
    })
    const keepDecision = database.prepare(
      'select * from we_media_candidate_decision where candidate_id = ? order by id desc limit 1'
    ).get(keepId) as Record<string, unknown>
    expect(keepDecision).toMatchObject({
      kind: 'recheck', from_status: 'pooled', to_status: 'pooled', outcome: 'timeliness-reviewed',
      reason: '窗口内压到公布+3h', decided_by_kind: 'agent', decided_by: 'zodiac-snake'
    })
    // 离池后不再显示/不再被按钮选中；右键点名返回已过期。
    expect(store.candidateBoard().pools.material.items.some((row) => row.id === expireId)).toBe(false)
    expect(selectAutoPickCandidates(database, state.now).some((candidate) => candidate.id === expireId)).toBe(false)
    expect(store.pickCandidateDirect({ candidateId: expireId })).toMatchObject({ ok: false, reason: 'expired' })
    expect(store.hasPendingTimelinessCandidates()).toBe(false)
  })

  it('keep 不许延后；覆盖不符/内容变/状态变/批次过期已用/已复评整批拒绝不写部分', () => {
    const { database, store, state } = seeded()
    const a = pooled(store, state, 'a')
    const b = pooled(store, state, 'b')
    database.prepare('update we_media_candidate set valid_until = ? where id = ?').run(NOW + HOUR, a)
    batchOf(database, store, [a, b], state.now)
    expect(store.reviewCandidatesByBatch({
      batchId: 'timeliness-1',
      verdicts: [
        { candidateId: a, action: 'keep', validUntil: NOW + 5 * HOUR, reason: 'x' },
        { candidateId: b, action: 'keep', reason: 'x' }
      ]
    })).toMatchObject({ ok: false, reason: 'widen-not-allowed' })
    expect(rowOf(database, a)).toMatchObject({ timeliness_reviewed_at: null })
    expect(rowOf(database, b)).toMatchObject({ timeliness_reviewed_at: null })

    expect(store.reviewCandidatesByBatch({
      batchId: 'timeliness-1',
      verdicts: [{ candidateId: a, action: 'keep', reason: 'x' }]
    })).toMatchObject({ ok: false, reason: 'verdicts-mismatch' })
    database.prepare("update we_media_candidate set content_hash = 'changed' where id = ?").run(a)
    expect(store.reviewCandidatesByBatch({
      batchId: 'timeliness-1',
      verdicts: [
        { candidateId: a, action: 'keep', reason: 'x' },
        { candidateId: b, action: 'keep', reason: 'x' }
      ]
    })).toMatchObject({ ok: false, reason: 'content-changed' })
    expect(rowOf(database, b)).toMatchObject({ timeliness_reviewed_at: null })

    // 恢复内容 hash 后用新批次验证状态变/过期/已用。
    const { database: db2, store: store2, state: state2 } = seeded()
    const c = pooled(store2, state2, 'c')
    const d = pooled(store2, state2, 'd')
    batchOf(db2, store2, [c, d], state2.now, 'batch-2')
    db2.prepare("update we_media_candidate set status = 'picked' where id = ?").run(c)
    expect(store2.reviewCandidatesByBatch({
      batchId: 'batch-2',
      verdicts: [
        { candidateId: c, action: 'keep', reason: 'x' },
        { candidateId: d, action: 'keep', reason: 'x' }
      ]
    })).toMatchObject({ ok: false, reason: 'status-changed' })
    expect(rowOf(db2, d)).toMatchObject({ timeliness_reviewed_at: null })
    expect(store2.activeTimelinessBatch()).toMatchObject({ batchId: 'batch-2' })
  })

  it('批次过期/已用/已复评整批拒；成功后批次置 used', () => {
    const { database, store, state } = seeded()
    const a = pooled(store, state, 'a')
    store.createTimelinessBatch({
      batchId: 'expired-batch',
      items: [{ candidateId: a, contentHash: String(rowOf(database, a).content_hash) }],
      createdAt: NOW - 2 * HOUR, expiresAt: NOW - HOUR
    })
    expect(store.reviewCandidatesByBatch({
      batchId: 'expired-batch', verdicts: [{ candidateId: a, action: 'keep', reason: 'x' }]
    })).toMatchObject({ ok: false, reason: 'batch-expired' })

    batchOf(database, store, [a], state.now, 'ok-batch')
    expect(store.reviewCandidatesByBatch({
      batchId: 'ok-batch', verdicts: [{ candidateId: a, action: 'keep', reason: 'x' }]
    })).toEqual({ ok: true, batchId: 'ok-batch', expired: 0, kept: 1 })
    expect(store.reviewCandidatesByBatch({
      batchId: 'ok-batch', verdicts: [{ candidateId: a, action: 'keep', reason: 'x' }]
    })).toMatchObject({ ok: false, reason: 'batch-used' })
    const b = pooled(store, state, 'b')
    batchOf(database, store, [b], state.now, 'reviewed-batch')
    database.prepare('update we_media_candidate set timeliness_reviewed_at = ? where id = ?').run(NOW, b)
    expect(store.reviewCandidatesByBatch({
      batchId: 'reviewed-batch', verdicts: [{ candidateId: b, action: 'keep', reason: 'x' }]
    })).toMatchObject({ ok: false, reason: 'already-reviewed' })
  })
})
