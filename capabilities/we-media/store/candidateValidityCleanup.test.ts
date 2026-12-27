import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import {
  candidateValidityCleanupPlan,
  reevaluateCandidatesByValidityPolicy
} from './candidateValidityCleanup'
import { createPublishBoardStore } from './publishBoardStore'

const NOW = 1_800_000_000_000
const HOUR = 3_600_000
const SCORE = { money: 2, figure: 2, drama: 2, timing: 3, evidence: 2, audience: 2 } as const

type Store = ReturnType<typeof createPublishBoardStore>

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(database, () => state.now)
  return { database, store, state }
}

function seedPooled(
  store: Store,
  state: { now: number },
  key: string,
  overrides: Readonly<Record<string, unknown>> = {}
): string {
  const submitted = store.submitCandidate({
    pool: 'material', contentKind: 'text', text: `候选 ${key}`,
    providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
    sourceKind: 'news', sourceRef: `news:${key}`, sourceLabel: key, idempotencyKey: key,
    eventAt: state.now - HOUR,
    ...overrides
  })
  if (!submitted.ok) throw new Error(submitted.detail)
  const session = `sess-${key}`
  const claimed = store.claimNextPendingGate(session)
  if (claimed?.candidate.id !== submitted.candidate.id) throw new Error(`claim failed ${key}`)
  const decided = store.decideCandidate({
    candidateId: submitted.candidate.id, sessionId: session, outcome: 'accept', canWrite: 'writable',
    validityKind: 'duration', validityHours: 12, score: SCORE, reason: `为什么选 ${key}`
  })
  if (!decided.ok) throw new Error(JSON.stringify(decided))
  return submitted.candidate.id
}

function rowOf(database: DatabaseSync, id: string): Record<string, unknown> {
  return database.prepare('select * from we_media_candidate where id = ?').get(id) as Record<string, unknown>
}

function makeOldLong(
  database: DatabaseSync,
  id: string,
  input: Readonly<{
    anchor?: number
    validityKind?: string
    validityHours?: number | null
    validUntil?: number | null
    timelinessKind?: string | null
    score?: boolean
  }>
): void {
  database.prepare(
    `update we_media_candidate
        set event_at = ?, source_published_at = null,
            validity_kind = ?, validity_hours = ?, valid_until = ?,
            timeliness_kind = ?, timeliness_anchor_at = null, judged_at = ?,
            score_total = ?, score_money = 2, score_figure = 2, score_drama = 2,
            score_audience = 2, score_timing = 3, score_evidence = 2, score_timing_until = null,
            scored_at = ?, score_content_hash = content_hash, score_version = 4, score_origin = 'gate'
      where id = ?`
  ).run(
    input.anchor ?? NOW - HOUR,
    input.validityKind ?? 'duration',
    input.validityHours === undefined ? 48 : input.validityHours,
    input.validUntil === undefined ? NOW + 47 * HOUR : input.validUntil,
    input.timelinessKind ?? 'standard',
    input.score === false ? null : NOW,
    input.score === false ? null : 88,
    input.score === false ? null : NOW,
    id
  )
}

describe('§9.48.2 旧池 pooled 清理 helper（只改 pooled；不删记录、不手改分、幂等）', () => {
  it('pooled 普通长有效期（anchor+7d>now）→ pending_gate 重判：清旧有效期/时效/旧分/judged_at，留 system recheck 决策，内容与 hash 不变', () => {
    const { database, store } = seeded()
    const id = seedPooled(store, { now: NOW }, 'old-long')
    makeOldLong(database, id, { anchor: NOW - 2 * HOUR, validityHours: 48, validUntil: NOW + 46 * HOUR })
    const before = rowOf(database, id)
    const plan = candidateValidityCleanupPlan(database, NOW)
    expect(plan.expired).toEqual([])
    expect(plan.requeued).toEqual([id])

    const result = reevaluateCandidatesByValidityPolicy(database, NOW)
    expect(result).toMatchObject({ scanned: 1, expired: 0, requeued: 1, requeuedIds: [id] })
    expect(rowOf(database, id)).toMatchObject({
      status: 'pending_gate', can_write: 'writable',
      validity_kind: 'none', validity_hours: null, valid_until: null, validity_reason: null,
      timeliness_kind: null, timeliness_anchor_at: null, timeliness_reviewed_at: null,
      score_total: null, score_audience: null, score_timing: null, scored_at: null,
      score_content_hash: null, score_version: null, score_origin: null, judged_at: null,
      gate_session_id: null, gate_claimed_at: null, gate_attempts: 0,
      gate_last_error: null, gate_last_attempt_at: null,
      text: before.text, content_hash: before.content_hash, entered_at: before.entered_at
    })
    expect(store.candidateDetail(id)?.recentDecision).toMatchObject({
      kind: 'recheck', fromStatus: 'pooled', toStatus: 'pending_gate',
      outcome: 'validity-policy-reeval', reason: 'validity-policy-reeval',
      decidedByKind: 'system', decidedBy: 'validity-policy-reeval'
    })
    expect(store.hasPendingGate()).toBe(true)
    // 幂等：再跑 0 变更。
    expect(reevaluateCandidatesByValidityPolicy(database, NOW)).toMatchObject({ expired: 0, requeued: 0 })
  })

  it('pooled 普通长有效期/none 且 anchor+7d<=now → expired（validity-policy-expired），不回池', () => {
    const { database, store } = seeded()
    const longOld = seedPooled(store, { now: NOW }, 'beyond-long')
    makeOldLong(database, longOld, { anchor: NOW - 8 * 24 * HOUR, validityHours: 200, validUntil: NOW + 100 * HOUR })
    const noneOld = seedPooled(store, { now: NOW }, 'beyond-none')
    makeOldLong(database, noneOld, {
      anchor: NOW - 8 * 24 * HOUR, validityKind: 'none', validityHours: null, validUntil: null
    })
    const result = reevaluateCandidatesByValidityPolicy(database, NOW)
    expect(result.expiredIds).toEqual(expect.arrayContaining([longOld, noneOld]))
    for (const id of [longOld, noneOld]) {
      expect(rowOf(database, id)).toMatchObject({ status: 'expired', expired_at: NOW, gate_session_id: null })
      expect(store.candidateDetail(id)?.recentDecision).toMatchObject({
        kind: 'expire', fromStatus: 'pooled', toStatus: 'expired',
        outcome: 'expired', reason: 'validity-policy-expired',
        decidedByKind: 'system', decidedBy: 'validity-policy-reeval'
      })
    }
    expect(reevaluateCandidatesByValidityPolicy(database, NOW)).toMatchObject({ expired: 0, requeued: 0 })
  })

  it('pooled none（≤7d）→ pending_gate；内部分析观点/released-actual/当前 ≤12h 普通不动', () => {
    const { database, store } = seeded()
    const noneRecent = seedPooled(store, { now: NOW }, 'none-recent')
    makeOldLong(database, noneRecent, { anchor: NOW - 2 * HOUR, validityKind: 'none', validityHours: null, validUntil: null })

    const current = seedPooled(store, { now: NOW }, 'current')
    makeOldLong(database, current, { anchor: NOW - HOUR, validityKind: 'duration', validityHours: 12, validUntil: NOW + 11 * HOUR })

    // 内部分析四家观点：即使旧长有效期超过 7 天也豁免不动。
    const internal = seedPooled(store, { now: NOW }, 'internal', {
      pool: 'view', providerKind: 'agent', providerId: 'zodiac-dog', providerLabel: '戌狗',
      sourceKind: 'analysis', sourceRef: 'analysis-run:run-1', sourceLabel: '戌狗'
    })
    makeOldLong(database, internal, {
      anchor: NOW - 8 * 24 * HOUR, validityKind: 'duration', validityHours: 48, validUntil: NOW + 48 * HOUR
    })

    // released-actual 旧行（3h 类别）不参与本次清理。
    const released = seedPooled(store, { now: NOW }, 'released')
    makeOldLong(database, released, {
      timelinessKind: 'released-actual', anchor: NOW - 8 * 24 * HOUR,
      validityKind: 'until_next_release', validityHours: null, validUntil: NOW + 30 * HOUR
    })

    const plan = candidateValidityCleanupPlan(database, NOW)
    expect(plan.requeued).toEqual([noneRecent])
    expect(plan.expired).toEqual([])
    const result = reevaluateCandidatesByValidityPolicy(database, NOW)
    expect(result).toMatchObject({ requeued: 1, expired: 0 })
    expect(rowOf(database, internal)).toMatchObject({ status: 'pooled', validity_hours: 48 })
    expect(rowOf(database, released)).toMatchObject({ status: 'pooled', valid_until: NOW + 30 * HOUR })
    expect(rowOf(database, current)).toMatchObject({ status: 'pooled', validity_hours: 12 })
    expect(rowOf(database, noneRecent)).toMatchObject({ status: 'pending_gate' })
  })

  it('不删记录、行数不变、不手工改内容或其它状态旧行', () => {
    const { database, store } = seeded()
    const id = seedPooled(store, { now: NOW }, 'row-count')
    makeOldLong(database, id, { anchor: NOW - HOUR })
    // 其它状态（used/picked/expired/rejected）不参与 pooled 清理。
    const other = seedPooled(store, { now: NOW }, 'other')
    makeOldLong(database, other, { anchor: NOW - 8 * 24 * HOUR, validityKind: 'none', validityHours: null, validUntil: null })
    database.prepare("update we_media_candidate set status = 'used', used_at = ? where id = ?").run(NOW, other)
    const beforeCount = Number((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n)
    reevaluateCandidatesByValidityPolicy(database, NOW)
    expect(Number((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n)).toBe(beforeCount)
    expect(rowOf(database, other)).toMatchObject({ status: 'used' })
  })
})

describe('§9.48.2 picked 释放路径：不主动扫 picked；释放时按政策回池/过期/重判', () => {
  function makePicked(database: DatabaseSync, id: string, postId = 'post-1'): void {
    database.prepare(
      "update we_media_candidate set status = 'picked', picked_post_id = ?, picked_by = 'user', picked_at = ?, used_at = null where id = ?"
    ).run(postId, NOW, id)
  }

  it('pooled 清理不碰 picked；releasePickedCandidatesByPost 旧长有效期（≤7d）→ pending_gate 重判，不直接回池', () => {
    const { database, store } = seeded()
    const picked = seedPooled(store, { now: NOW }, 'picked-long')
    makeOldLong(database, picked, { anchor: NOW - 2 * HOUR, validityHours: 48, validUntil: NOW + 46 * HOUR })
    makePicked(database, picked)
    expect(reevaluateCandidatesByValidityPolicy(database, NOW)).toMatchObject({ requeued: 0, expired: 0 })
    expect(rowOf(database, picked)).toMatchObject({ status: 'picked' })

    expect(store.releasePickedCandidatesByPost('post-1')).toBe(1)
    expect(rowOf(database, picked)).toMatchObject({
      status: 'pending_gate', picked_post_id: null, picked_by: null, picked_at: null,
      validity_kind: 'none', valid_until: null, score_total: null, judged_at: null,
      gate_session_id: null, gate_claimed_at: null
    })
    expect(store.candidateDetail(picked)?.recentDecision).toMatchObject({
      kind: 'recheck', fromStatus: 'picked', toStatus: 'pending_gate',
      outcome: 'validity-policy-reeval', decidedBy: 'validity-policy-reeval'
    })
  })

  it('picked 旧长有效期/none 且 anchor+7d<=now → 直接 expired（validity-policy-expired），不回池', () => {
    const { database, store } = seeded()
    const longOld = seedPooled(store, { now: NOW }, 'picked-old-long')
    makeOldLong(database, longOld, { anchor: NOW - 8 * 24 * HOUR, validityHours: 240, validUntil: NOW + 100 * HOUR })
    makePicked(database, longOld)
    const noneOld = seedPooled(store, { now: NOW }, 'picked-old-none')
    makeOldLong(database, noneOld, { anchor: NOW - 8 * 24 * HOUR, validityKind: 'none', validityHours: null, validUntil: null })
    makePicked(database, noneOld)
    expect(store.releasePickedCandidatesByPost('post-1')).toBe(2)
    for (const id of [longOld, noneOld]) {
      expect(rowOf(database, id)).toMatchObject({ status: 'expired', expired_at: NOW, picked_post_id: null })
      expect(store.candidateDetail(id)?.recentDecision).toMatchObject({
        kind: 'expire', fromStatus: 'picked', toStatus: 'expired',
        reason: 'validity-policy-expired', decidedBy: 'validity-policy-reeval'
      })
    }
  })

  it('picked 常规 ≤12h 照旧回 pooled（unassign/run-ended）；内部分析 none 与 released-actual 按原窗口', () => {
    const { database, store } = seeded()
    const normal = seedPooled(store, { now: NOW }, 'picked-normal')
    makeOldLong(database, normal, { anchor: NOW - HOUR, validityKind: 'duration', validityHours: 12, validUntil: NOW + 11 * HOUR })
    makePicked(database, normal, 'post-normal')
    expect(store.releasePickedCandidatesByPost('post-normal')).toBe(1)
    expect(rowOf(database, normal)).toMatchObject({ status: 'pooled', valid_until: NOW + 11 * HOUR })
    expect(store.candidateDetail(normal)?.recentDecision).toMatchObject({
      kind: 'unassign', fromStatus: 'picked', toStatus: 'pooled', decidedBy: 'run-ended'
    })

    // 内部分析观点 none：沿用原窗口回 pooled。
    const internal = seedPooled(store, { now: NOW }, 'picked-internal', {
      pool: 'view', providerKind: 'agent', providerId: 'zodiac-dog', providerLabel: '戌狗',
      sourceKind: 'analysis', sourceRef: 'analysis-run:run-2', sourceLabel: '戌狗'
    })
    database.prepare(
      "update we_media_candidate set validity_kind = 'none', validity_hours = null, valid_until = null where id = ?"
    ).run(internal)
    makePicked(database, internal, 'post-internal')
    expect(store.releasePickedCandidatesByPost('post-internal')).toBe(1)
    expect(rowOf(database, internal)).toMatchObject({ status: 'pooled', valid_until: null })

    // released-actual 仍在窗口：回 pooled；超窗：按原窗口 expired（run-ended-expired）。
    const releasedOk = seedPooled(store, { now: NOW }, 'picked-released-ok')
    makeOldLong(database, releasedOk, {
      timelinessKind: 'released-actual', anchor: NOW - HOUR,
      validityKind: 'until_next_release', validityHours: null, validUntil: NOW + 2 * HOUR
    })
    makePicked(database, releasedOk, 'post-rel-ok')
    expect(store.releasePickedCandidatesByPost('post-rel-ok')).toBe(1)
    expect(rowOf(database, releasedOk)).toMatchObject({ status: 'pooled' })

    const releasedOld = seedPooled(store, { now: NOW }, 'picked-released-old')
    makeOldLong(database, releasedOld, {
      timelinessKind: 'released-actual', anchor: NOW - 5 * HOUR,
      validityKind: 'until_next_release', validityHours: null, validUntil: NOW - HOUR
    })
    makePicked(database, releasedOld, 'post-rel-old')
    expect(store.releasePickedCandidatesByPost('post-rel-old')).toBe(1)
    expect(rowOf(database, releasedOld)).toMatchObject({ status: 'expired', expired_at: NOW })
    expect(store.candidateDetail(releasedOld)?.recentDecision).toMatchObject({ kind: 'expire', decidedBy: 'run-ended-expired' })
  })
})
