import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { CANDIDATE_PICK_PASS_TTL_MS } from './candidatePick'
import { createPublishBoardStore } from './publishBoardStore'

const NOW = 60_000_000_000
const HOUR = 3_600_000

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(database, () => state.now)
  return { database, store, state }
}

function submitted(
  store: ReturnType<typeof createPublishBoardStore>,
  state: { now: number },
  key: string,
  extra: Record<string, unknown> = {}
): string {
  state.now += 1_000
  const result = store.submitCandidate({
    pool: 'material', contentKind: 'text', text: `候选 ${key}`,
    providerKind: 'agent', providerId: 'intelligence', providerLabel: '申猴',
    sourceKind: 'news', sourceRef: key, sourceLabel: key, idempotencyKey: key,
    ...extra
  })
  if (!result.ok) throw new Error(result.detail)
  return result.candidate.id
}

function pooled(
  database: DatabaseSync,
  store: ReturnType<typeof createPublishBoardStore>,
  state: { now: number },
  key: string,
  extra: Record<string, unknown> = {},
  validity: Readonly<{ validUntil?: number }> = {}
): string {
  const id = submitted(store, state, key, extra)
  database.prepare('update we_media_candidate set gate_session_id = ? where id = ?').run(`sess-${key}`, id)
  const decision = store.decideCandidate({
    candidateId: id,
    sessionId: `sess-${key}`,
    outcome: 'accept', score: { audience: 3, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 },
    canWrite: 'writable',
    validityKind: validity.validUntil === undefined ? 'none' : 'until_next_release',
    ...(validity.validUntil === undefined ? {} : { validUntil: validity.validUntil }),
    reason: '可以写'
  })
  if (!decision.ok) throw new Error(decision.reason)
  return id
}

describe('S4 候选挑选：pickPass 与 pooled→picked', () => {
  it('pickPass：复用未用未过期的；用掉/过期后重新生成；TTL 30 分钟', () => {
    const { database, store, state } = seeded()
    const first = store.issuePickPass('gate-accept')
    expect(first).toMatchObject({ reused: false, createdAt: state.now, expiresAt: state.now + CANDIDATE_PICK_PASS_TTL_MS })
    const second = store.issuePickPass('gate-accept')
    expect(second).toMatchObject({ pass: first.pass, reused: true })
    database.prepare('update we_media_candidate_pick_pass set used_at = ? where pass = ?').run(state.now, first.pass)
    const third = store.issuePickPass('gate-accept')
    expect(third.pass).not.toBe(first.pass)
    expect(third.reused).toBe(false)
    state.now = third.expiresAt + 1
    const fourth = store.issuePickPass('gate-accept')
    expect(fourth.pass).not.toBe(third.pass)
  })

  it('list：pass 缺失/已用/过期具名拒绝；有效时只列两池 pooled+writable 未过期项并给计数', () => {
    const { database, store: s2, state: st2 } = seeded()
    const m = pooled(database, s2, st2, 'm')
    const v = pooled(database, s2, st2, 'v', { pool: 'view' })
    const rejectedId = submitted(s2, st2, 'rej')
    database.prepare('update we_media_candidate set gate_session_id = ? where id = ?').run('sess-rej', rejectedId)
    s2.decideCandidate({ candidateId: rejectedId, sessionId: 'sess-rej', outcome: 'reject', score: { audience: 3, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 }, canWrite: 'unwritable', validityKind: 'none', reason: '不值' })
    const pass = s2.issuePickPass('gate-accept')
    const listed = s2.pickableCandidates(pass.pass)
    expect(listed).toMatchObject({ ok: true, counts: { material: 1, view: 1 } })
    if (!listed.ok) return
    expect(listed.items.map((item) => item.id).sort()).toEqual([m, v].sort())
    expect(listed.items.find((item) => item.id === m)).toMatchObject({ pool: 'material', providerLabel: '申猴' })
    expect(listed.items.some((item) => item.id === rejectedId)).toBe(false)
    expect(s2.pickableCandidates('missing')).toEqual({ ok: false, reason: 'pass-missing' })
    database.prepare('update we_media_candidate_pick_pass set used_at = ? where pass = ?').run(st2.now, pass.pass)
    expect(s2.pickableCandidates(pass.pass)).toEqual({ ok: false, reason: 'pass-used' })
    const expired = s2.issuePickPass('gate-accept')
    st2.now = expired.expiresAt + 1
    expect(s2.pickableCandidates(expired.pass)).toEqual({ ok: false, reason: 'pass-expired' })
  })

  it('pick：可用主素材+补充+观点一次选中；pass 同时用掉；同 pass 再挑 pass-used；非可挑候选取具名原因', () => {
    const { database, store, state } = seeded()
    const primary = pooled(database, store, state, 'primary')
    const supplement = pooled(database, store, state, 'supplement')
    const view = pooled(database, store, state, 'view', { pool: 'view', userRequest: '用户原话' })
    const rejected = submitted(store, state, 'rejected')
    database.prepare('update we_media_candidate set gate_session_id = ? where id = ?').run('sess-rejected', rejected)
    store.decideCandidate({ candidateId: rejected, sessionId: 'sess-rejected', outcome: 'reject', score: { audience: 3, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 }, canWrite: 'unwritable', validityKind: 'none', reason: '不值' })
    const pass = store.issuePickPass('gate-accept')

    expect(store.pickCandidates({ pickPass: 'missing', primaryMaterialId: primary })).toEqual({ ok: false, reason: 'pass-missing' })
    expect(store.pickCandidates({ pickPass: pass.pass, primaryMaterialId: rejected })).toMatchObject({ ok: false, reason: 'candidate-not-eligible' })
    expect(store.pickCandidates({ pickPass: pass.pass, primaryMaterialId: view })).toMatchObject({ ok: false, reason: 'candidate-not-eligible' })

    const moved = store.pickCandidates({
      pickPass: pass.pass, primaryMaterialId: primary,
      supplementaryMaterialIds: [supplement], primaryViewId: view
    })
    expect(moved).toMatchObject({ ok: true, pass: pass.pass })
    if (!moved.ok) return
    expect(moved.candidates.map((candidate) => candidate.role)).toEqual(['primary', 'supplementary', 'view'])
    expect(moved.candidates[2]!.userRequest).toBe('用户原话')
    for (const id of [primary, supplement, view]) {
      expect(store.candidateDetail(id)).toMatchObject({ status: 'picked' })
      expect(store.candidateDetail(id)?.recentDecision).toMatchObject({ kind: 'pick', outcome: 'picked', decidedBy: 'zodiac-snake', decidedByKind: 'agent' })
      expect(store.candidateDetail(id)?.pickedPostId).toBeUndefined()
      expect((database.prepare('select picked_by from we_media_candidate where id = ?').get(id) as { picked_by: string }).picked_by).toBe('zodiac-snake')
    }
    expect(store.candidateBoard().pools.material.items.some((row) => row.id === primary)).toBe(false)
    expect(store.pickableCandidates(pass.pass)).toEqual({ ok: false, reason: 'pass-used' })
    const secondPass = store.issuePickPass('gate-accept')
    expect(store.pickCandidates({ pickPass: secondPass.pass, primaryMaterialId: primary })).toMatchObject({ ok: false, reason: 'candidate-not-eligible' })
  })

  it('纯图片素材（无正文无链接）拒为 material-unusable；pass 不消耗、候选不变', () => {
    const { database, store, state } = seeded()
    const image = pooled(database, store, state, 'image', {
      contentKind: 'image', text: '', imageRef: `${'a'.repeat(64)}.png`, imageState: 'stored'
    })
    const pass = store.issuePickPass('gate-accept')
    expect(store.pickCandidates({ pickPass: pass.pass, primaryMaterialId: image })).toMatchObject({ ok: false, reason: 'material-unusable' })
    expect(store.candidateDetail(image)?.status).toBe('pooled')
    expect(store.pickableCandidates(pass.pass)).toMatchObject({ ok: true, counts: { material: 1 } })
  })

  it('失败补偿回 pooled 且 pass 复位；attach 关联 picked_post_id，成帖→used，成帖前结束→pooled/expired', () => {
    const { database, store, state } = seeded()
    const pass = store.issuePickPass('gate-accept')
    const rolling = pooled(database, store, state, 'rolling')
    const rolled = store.pickCandidates({ pickPass: pass.pass, primaryMaterialId: rolling })
    expect(rolled.ok).toBe(true)
    expect(store.rollbackPick({ pass: pass.pass, candidateIds: [rolling] })).toBe(1)
    expect(store.candidateDetail(rolling)).toMatchObject({ status: 'pooled' })
    expect(store.candidateDetail(rolling)?.pickedPostId).toBeUndefined()
    expect(store.candidateDetail(rolling)?.recentDecision).toMatchObject({ kind: 'unassign', decidedBy: 'start-failed' })
    expect(store.pickableCandidates(pass.pass)).toMatchObject({ ok: true, counts: { material: 1 } })

    // 成帖：attach → mark used。
    const used = pooled(database, store, state, 'used')
    const pass2 = store.issuePickPass('gate-accept')
    expect(store.pickCandidates({ pickPass: pass2.pass, primaryMaterialId: used }).ok).toBe(true)
    expect(store.attachPickedPost({ postId: 'postgen:used', candidateIds: [used] })).toBe(1)
    expect(store.candidateDetail(used)?.pickedPostId).toBe('postgen:used')
    expect(store.markCandidatesUsedByPost('postgen:used')).toBe(1)
    expect(store.candidateDetail(used)).toMatchObject({ status: 'used', pickedPostId: 'postgen:used' })
    expect((database.prepare('select used_at from we_media_candidate where id = ?').get(used) as { used_at: number }).used_at).toBe(state.now)
    expect(store.candidateDetail(used)?.recentDecision).toMatchObject({ kind: 'used', decidedBy: 'post-published' })
    expect(store.releasePickedCandidatesByPost('postgen:used')).toBe(0)
    expect(store.candidateDetail(used)?.status).toBe('used')

    // 成帖前结束（未过期 → pooled）。
    const back = pooled(database, store, state, 'back')
    const pass3 = store.issuePickPass('gate-accept')
    expect(store.pickCandidates({ pickPass: pass3.pass, primaryMaterialId: back }).ok).toBe(true)
    store.attachPickedPost({ postId: 'postgen:back', candidateIds: [back] })
    expect(store.releasePickedCandidatesByPost('postgen:back')).toBe(1)
    expect(store.candidateDetail(back)).toMatchObject({ status: 'pooled' })
    expect(store.candidateDetail(back)?.pickedPostId).toBeUndefined()
    expect(store.candidateDetail(back)?.recentDecision).toMatchObject({ kind: 'unassign', decidedBy: 'run-ended' })

    // 成帖前结束且已过期 → expired。
    const expiring = pooled(database, store, state, 'expiring', {}, { validUntil: NOW + 2 * HOUR })
    const pass4 = store.issuePickPass('gate-accept')
    expect(store.pickCandidates({ pickPass: pass4.pass, primaryMaterialId: expiring }).ok).toBe(true)
    store.attachPickedPost({ postId: 'postgen:expiring', candidateIds: [expiring] })
    state.now += 3 * HOUR
    expect(store.releasePickedCandidatesByPost('postgen:expiring')).toBe(1)
    expect(store.candidateDetail(expiring)).toMatchObject({ status: 'expired' })
    expect(store.candidateDetail(expiring)?.recentDecision).toMatchObject({ kind: 'expire', decidedBy: 'run-ended-expired' })
  })

  it('观点单独作主内容（§9.9）：primaryViewId 单独给 → role primary/pool view 排第一，pass 用掉，候选 picked', () => {
    const { database, store, state } = seeded()
    const view = pooled(database, store, state, 'view-only', {
      pool: 'view', title: '@Cobie 的博主帖（观点）', url: 'https://x.com/Cobie/status/1',
      sourceKind: 'external', sourceRef: 'x-post:p1', sourcePublishedAt: NOW
    })
    const pass = store.issuePickPass('gate-accept')
    const moved = store.pickCandidates({ pickPass: pass.pass, primaryViewId: view })
    expect(moved).toMatchObject({
      ok: true,
      candidates: [{
        id: view, role: 'primary', pool: 'view', title: '@Cobie 的博主帖（观点）',
        text: '候选 view-only', url: 'https://x.com/Cobie/status/1',
        sourceKind: 'external', sourceRef: 'x-post:p1', sourcePublishedAt: NOW
      }]
    })
    expect(store.candidateDetail(view)).toMatchObject({ status: 'picked' })
    expect(store.pickableCandidates(pass.pass)).toEqual({ ok: false, reason: 'pass-used' })
  })

  it('观点不可用（空文本且无链接）→ view-unusable，pass 不消耗、全部候选不变（主或补充都适用）', () => {
    const { database, store, state } = seeded()
    const material = pooled(database, store, state, 'mat-main')
    const viewImage = pooled(database, store, state, 'view-image', {
      pool: 'view', contentKind: 'image', text: '', imageRef: `${'a'.repeat(64)}.png`, imageState: 'stored'
    })
    const pass = store.issuePickPass('gate-accept')
    expect(store.pickCandidates({ pickPass: pass.pass, primaryViewId: viewImage }))
      .toMatchObject({ ok: false, reason: 'view-unusable' })
    expect(store.candidateDetail(viewImage)).toMatchObject({ status: 'pooled' })
    expect(store.pickableCandidates(pass.pass)).toMatchObject({ ok: true })
    // 作补充观点同样拒，主素材也不能被消耗。
    expect(store.pickCandidates({ pickPass: pass.pass, primaryMaterialId: material, primaryViewId: viewImage }))
      .toMatchObject({ ok: false, reason: 'view-unusable' })
    expect(store.candidateDetail(material)).toMatchObject({ status: 'pooled' })
    expect(store.candidateDetail(viewImage)).toMatchObject({ status: 'pooled' })
    expect(store.pickableCandidates(pass.pass)).toMatchObject({ ok: true, counts: { material: 1, view: 1 } })
  })

  it('activePickPass / trigger 升级 / pickableMainCounts（§9.8–9.9）', () => {
    const { database, store, state } = seeded()
    const view = pooled(database, store, state, 'v-main', { pool: 'view', text: '观点正文' })
    const image = pooled(database, store, state, 'm-image', { contentKind: 'image', text: '', imageRef: `${'b'.repeat(64)}.png`, imageState: 'stored' })
    expect(store.pickableMainCounts()).toEqual({ material: 0, view: 1 })
    expect(store.activePickPass()).toBeUndefined()
    const gatePass = store.issuePickPass('gate-accept')
    expect(store.activePickPass()).toMatchObject({ pass: gatePass.pass, trigger: 'gate-accept', createdAt: state.now })
    const userPass = store.issuePickPass('user-button')
    expect(userPass).toMatchObject({ pass: gatePass.pass, reused: true })
    expect(store.activePickPass()).toMatchObject({ pass: gatePass.pass, trigger: 'user-button' })
    // gate-accept 复用不降级。
    expect(store.issuePickPass('gate-accept').pass).toBe(gatePass.pass)
    expect(store.activePickPass()?.trigger).toBe('user-button')
    // 用掉后没有活跃 pass。
    expect(store.pickCandidates({ pickPass: gatePass.pass, primaryViewId: view }).ok).toBe(true)
    expect(store.activePickPass()).toBeUndefined()
    expect(store.pickableMainCounts()).toEqual({ material: 0, view: 0 })
    expect(store.candidateDetail(image)?.status).toBe('pooled')
  })

  it('claim（§9.8 并发）：user-button 重复 claim wakeOwner=false；旧 gate-accept 升 user-button wakeOwner=true；同 now 重签新 rowid/wakeId', () => {
    const { store } = seeded()
    const first = store.issuePickPass('user-button')
    expect(first).toMatchObject({ reused: false, wakeOwner: true })
    expect(typeof first.wakeId).toBe('number')
    expect(store.issuePickPass('user-button')).toMatchObject({
      pass: first.pass, reused: true, wakeOwner: false, wakeId: first.wakeId
    })
    const { store: gateStore } = seeded()
    const gate = gateStore.issuePickPass('gate-accept')
    expect(gate).toMatchObject({ reused: false, wakeOwner: true })
    expect(gateStore.issuePickPass('user-button')).toMatchObject({
      pass: gate.pass, reused: true, wakeOwner: true, wakeId: gate.wakeId
    })
    expect(gateStore.issuePickPass('user-button').wakeOwner).toBe(false)
    expect(store.invalidatePickPass(first.pass)).toBe(true)
    const reissued = store.issuePickPass('user-button')
    expect(reissued).toMatchObject({ reused: false, wakeOwner: true })
    expect(reissued.pass).not.toBe(first.pass)
    expect(reissued.wakeId).not.toBe(first.wakeId)
  })
})
