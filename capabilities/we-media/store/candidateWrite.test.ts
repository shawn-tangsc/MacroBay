import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createPublishBoardStore, type PublishBoardStore } from './publishBoardStore'

const NOW = 20_000_000_000
const HOUR = 3_600_000

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(database, () => state.now)
  return { database, store, state }
}

const baseSubmit = {
  pool: 'material' as const,
  contentKind: 'text' as const,
  text: '一条真实的候选素材正文',
  providerKind: 'agent' as const,
  providerId: 'intelligence',
  providerLabel: '申猴',
  sourceKind: 'news' as const,
  sourceRef: 'news-1',
  sourceLabel: '新闻标题',
  idempotencyKey: 'idem-1'
}

function submitted(store: PublishBoardStore, overrides: Partial<typeof baseSubmit> = {}): string {
  const result = store.submitCandidate({ ...baseSubmit, ...overrides })
  if (!result.ok) throw new Error(result.detail)
  return result.candidate.id
}

function claim(database: DatabaseSync, id: string, sessionId = 'sess-1'): void {
  database.prepare(
    `update we_media_candidate set gate_session_id = ?, gate_claimed_at = ?, gate_attempts = gate_attempts + 1 where id = ?`
  ).run(sessionId, NOW, id)
}

describe('S3 候选唯一写口（submit/decide/discard/retry/expire）', () => {
  it('入池：形状校验、pending_gate + submit 留痕、幂等只一条、同内容不同 key 不自动合并', () => {
    const { database, store } = seeded()
    expect(store.submitCandidate({ ...baseSubmit, text: '   ' }).ok).toBe(false)
    expect(store.submitCandidate({ ...baseSubmit, url: 'file:///etc/passwd', contentKind: 'link' }).ok).toBe(false)
    expect(store.submitCandidate({ ...baseSubmit, contentKind: 'link' }).ok).toBe(false)
    expect(store.submitCandidate({ ...baseSubmit, contentKind: 'image' }).ok).toBe(false)
    expect(store.submitCandidate({ ...baseSubmit, text: 'x'.repeat(20_001) }).ok).toBe(false)
    expect(store.submitCandidate({ ...baseSubmit, providerKind: 'bogus' as never }).ok).toBe(false)

    const first = store.submitCandidate(baseSubmit)
    expect(first).toMatchObject({ ok: true, idempotent: false, candidate: { status: 'pending_gate' } })
    if (!first.ok) return
    const again = store.submitCandidate(baseSubmit)
    expect(again).toMatchObject({ ok: true, idempotent: true, candidate: { id: first.candidate.id, status: 'pending_gate' } })
    expect(Number((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n)).toBe(1)
    const detail = store.candidateDetail(first.candidate.id)!
    expect(detail.status).toBe('pending_gate')
    expect(detail.decisions.map((entry) => entry.kind)).toEqual(['submit'])
    expect(detail.text).toBe(baseSubmit.text)

    const differentKey = store.submitCandidate({ ...baseSubmit, idempotencyKey: 'idem-2' })
    expect(differentKey.ok).toBe(true)
    if (!differentKey.ok) return
    expect(differentKey.candidate.id).not.toBe(first.candidate.id)
    expect(Number((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n)).toBe(2)
  })

  it('初判 accept：必须可写 + 合法有效期；duration 服务侧按小时算 valid_until；冲突与形状不合拒绝', () => {
    const { database, store, state } = seeded()
    const id = submitted(store)
    claim(database, id)

    const invalid = store.decideCandidate({ candidateId: id, sessionId: 'sess-1', outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'unwritable', validityKind: 'none' })
    expect(invalid).toMatchObject({ ok: false, reason: 'invalid-shape' })
    const badHours = store.decideCandidate({ candidateId: id, sessionId: 'sess-1', outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable', validityKind: 'duration' })
    expect(badHours).toMatchObject({ ok: false, reason: 'invalid-shape' })
    const badSession = store.decideCandidate({ candidateId: id, sessionId: 'sess-other', outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable', validityKind: 'none' })
    expect(badSession).toMatchObject({ ok: false, reason: 'session-mismatch' })

    const decided = store.decideCandidate({
      candidateId: id, sessionId: 'sess-1', outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable',
      validityKind: 'duration', validityHours: 24, reason: '可以写'
    })
    expect(decided).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    const detail = store.candidateDetail(id)!
    expect(detail).toMatchObject({
      status: 'pooled', canWrite: 'writable', validityKind: 'duration', validityHours: 12,
      validUntil: state.now + 12 * HOUR, judgedAt: state.now, validityState: 'ok', writable: true,
      statusReason: '可以写'
    })
    expect(detail.recentDecision).toMatchObject({ kind: 'gate', outcome: 'accept', sessionId: 'sess-1' })
    expect(detail.decisions.map((entry) => entry.kind)).toEqual(['submit', 'gate'])
    expect(store.decideCandidate({
      candidateId: id, sessionId: 'sess-1', outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable', validityKind: 'none'
    })).toEqual({ ok: true, status: 'pooled', idempotent: true })
    expect(store.decideCandidate({
      candidateId: id, sessionId: 'sess-1', outcome: 'reject', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'unwritable', validityKind: 'none', reason: '改判'
    })).toMatchObject({ ok: false, reason: 'conflict', currentStatus: 'pooled' })
  })

  it('初判 accept 的 until_next_release 带具体时刻、none 为 null；reject 必须不写且无有效期；failed 进判定未成', () => {
    const { database, store } = seeded()
    const releaseId = submitted(store, { idempotencyKey: 'release' })
    claim(database, releaseId)
    expect(store.decideCandidate({
      candidateId: releaseId, sessionId: 'sess-1', outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable',
      validityKind: 'until_next_release', validityHours: 12 as never, reason: '至下次公布'
    })).toMatchObject({ ok: false, reason: 'invalid-shape' })
    const until = NOW + 6 * HOUR
    expect(store.decideCandidate({
      candidateId: releaseId, sessionId: 'sess-1', outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable',
      validityKind: 'until_next_release', validUntil: until
    })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    expect(store.candidateDetail(releaseId)?.validUntil).toBe(until)

    const noneId = submitted(store, { idempotencyKey: 'none' })
    claim(database, noneId)
    expect(store.decideCandidate({
      candidateId: noneId, sessionId: 'sess-1', outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable', validityKind: 'none'
    })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    expect(store.candidateDetail(noneId)).toMatchObject({
      validityKind: 'duration', validityHours: 12, validUntil: NOW + 12 * HOUR
    })

    const rejectId = submitted(store, { idempotencyKey: 'reject' })
    claim(database, rejectId)
    expect(store.decideCandidate({
      candidateId: rejectId, sessionId: 'sess-1', outcome: 'reject', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'unwritable', validityKind: 'none'
    })).toMatchObject({ ok: false, reason: 'invalid-shape' })
    expect(store.decideCandidate({
      candidateId: rejectId, sessionId: 'sess-1', outcome: 'reject', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'unwritable', validityKind: 'none', reason: '不写'
    })).toEqual({ ok: true, status: 'rejected' })
    expect(store.candidateDetail(rejectId)).toMatchObject({
      status: 'rejected', canWrite: 'unwritable', validityKind: 'none', validityState: 'not_stored', writable: false
    })

    const failId = submitted(store, { idempotencyKey: 'fail' })
    claim(database, failId)
    expect(store.decideCandidate({
      candidateId: failId, sessionId: 'sess-1', outcome: 'failed', canWrite: 'writable', validityKind: 'none', reason: '图片读不到'
    })).toEqual({ ok: true, status: 'gate_failed' })
    expect(store.candidateDetail(failId)).toMatchObject({ status: 'gate_failed', statusReason: '图片读不到' })
  })

  it('丢弃只允许未成单状态；retry 只认 gate_failed；其它状态冲突', () => {
    const { database, store } = seeded()
    const pendingId = submitted(store, { idempotencyKey: 'discard-pending' })
    expect(store.discardCandidate({ candidateId: pendingId, reason: '' })).toMatchObject({ ok: false, reason: 'invalid-shape' })
    expect(store.discardCandidate({ candidateId: pendingId, reason: '用户丢弃' })).toEqual({ ok: true, status: 'discarded' })
    expect(store.candidateDetail(pendingId)?.status).toBe('discarded')
    expect(store.retryCandidate({ candidateId: pendingId })).toMatchObject({ ok: false, reason: 'conflict', currentStatus: 'discarded' })

    const failedId = submitted(store, { idempotencyKey: 'discard-failed' })
    claim(database, failedId)
    store.decideCandidate({ candidateId: failedId, sessionId: 'sess-1', outcome: 'failed', canWrite: 'writable', validityKind: 'none', reason: '未成' })
    expect(store.retryCandidate({ candidateId: failedId, reason: '重试' })).toEqual({ ok: true, status: 'pending_gate' })
    expect(store.candidateDetail(failedId)?.status).toBe('pending_gate')
    expect(store.candidateDetail(failedId)?.decisions.map((entry) => entry.kind)).toEqual(['submit', 'gate', 'retry'])

    const pooledId = submitted(store, { idempotencyKey: 'discard-pooled' })
    claim(database, pooledId)
    store.decideCandidate({ candidateId: pooledId, sessionId: 'sess-1', outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable', validityKind: 'none' })
    database.prepare(`update we_media_candidate set status = 'picked', picked_post_id = 'post-1' where id = ?`).run(pooledId)
    expect(store.discardCandidate({ candidateId: pooledId, reason: '用户丢弃' })).toMatchObject({ ok: false, reason: 'conflict', currentStatus: 'picked' })
  })

  it('到期移出：pooled 且 valid_until<=now → expired+expired_at+decision(expire)；不碰 picked/used/未到期/不设', () => {
    const { database, store, state } = seeded()
    const make = (key: string, validUntil: number | undefined): string => {
      const id = submitted(store, { idempotencyKey: key })
      claim(database, id, `sess-${key}`)
      expect(store.decideCandidate({
        candidateId: id, sessionId: `sess-${key}`, outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable',
        validityKind: 'until_next_release', validUntil
      })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
      return id
    }
    const dueId = make('due', NOW + HOUR)
    const futureId = make('future', NOW + 10 * HOUR)
    const noneId = submitted(store, { idempotencyKey: 'none-expire' })
    claim(database, noneId, 'sess-none-expire')
    store.decideCandidate({ candidateId: noneId, sessionId: 'sess-none-expire', outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable', validityKind: 'none' })
    const pickedId = make('picked', NOW + HOUR)
    database.prepare(`update we_media_candidate set status = 'picked', picked_post_id = 'post-1' where id = ?`).run(pickedId)
    const usedId = make('used', NOW + HOUR)
    database.prepare(`update we_media_candidate set status = 'used', used_at = ? where id = ?`).run(NOW, usedId)

    state.now = NOW + HOUR + 1
    expect(store.expireCandidates()).toEqual({ expired: 1 })
    expect(store.candidateDetail(dueId)).toMatchObject({ status: 'expired', expiredAt: state.now, validityState: 'gone', writable: false })
    expect(store.candidateDetail(dueId)?.recentDecision).toMatchObject({ kind: 'expire', outcome: 'expired', decidedByKind: 'system' })
    expect(store.candidateDetail(futureId)?.status).toBe('pooled')
    expect(store.candidateDetail(noneId)?.status).toBe('pooled')
    expect(store.candidateDetail(pickedId)?.status).toBe('picked')
    expect(store.candidateDetail(usedId)?.status).toBe('used')
    expect(store.expireCandidates()).toEqual({ expired: 0 })
    expect(store.candidateBoard().pools.material.items.some((row) => row.id === dueId)).toBe(false)
  })
})
