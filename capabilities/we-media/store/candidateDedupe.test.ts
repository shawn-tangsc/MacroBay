import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createCandidateSchema } from './candidateSchema'
import { createPublishBoardStore } from './publishBoardStore'
import {
  normalizeCandidateTitle,
  normalizeCandidateUrl,
  supersedeCandidate
} from './candidateWrite'

const NOW = 30_000_000_000

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(database, () => state.now)
  return { database, store, state }
}

function submit(
  store: ReturnType<typeof createPublishBoardStore>,
  state: { now: number },
  key: string,
  overrides: Readonly<Record<string, unknown>> = {}
): string {
  state.now += 1_000
  const result = store.submitCandidate({
    pool: 'material', contentKind: 'text', text: `候选 ${key}`,
    providerKind: 'agent', providerId: 'intelligence', providerLabel: '申猴',
    sourceKind: 'news', sourceRef: key, sourceLabel: key, idempotencyKey: key,
    ...overrides
  })
  if (!result.ok) throw new Error(result.detail)
  return result.candidate.id
}

function claim(database: DatabaseSync, id: string, sessionId = 'sess-1'): void {
  database.prepare('update we_media_candidate set gate_session_id = ?, gate_claimed_at = ? where id = ?')
    .run(sessionId, NOW, id)
}

function accepted(
  database: DatabaseSync,
  store: ReturnType<typeof createPublishBoardStore>,
  state: { now: number },
  key: string,
  overrides: Readonly<Record<string, unknown>> = {}
): string {
  const id = submit(store, state, key, overrides)
  claim(database, id, `sess-${key}`)
  const result = store.decideCandidate({
    candidateId: id, sessionId: `sess-${key}`, outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable',
    validityKind: 'none', reason: '可写'
  })
  if (!result.ok) throw new Error(result.detail ?? result.reason)
  return id
}

function countOf(database: DatabaseSync, table: string): number {
  return Number((database.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n)
}

describe('代码层规范化去重（§9.10.4）', () => {
  it('URL 规范化：大小写/默认端口/www/fragment/末尾斜杠/跟踪参数/query 排序各变体同键', () => {
    expect(normalizeCandidateUrl('HTTPS://WWW.Example.com:443/a/b/?utm_source=x&b=2&a=1&fbclid=z#frag'))
      .toBe('https://example.com/a/b?a=1&b=2')
    expect(normalizeCandidateUrl('https://example.com/a/b?b=2&a=1'))
      .toBe('https://example.com/a/b?a=1&b=2')
    expect(normalizeCandidateUrl('https://example.com/')).toBe('https://example.com/')
    expect(normalizeCandidateUrl('file:///etc/passwd')).toBeUndefined()
  })

  it('标题规范化：NFKC/trim/合并空白/小写；空标题无键', () => {
    expect(normalizeCandidateTitle('  ＢＴＣ   News \n TODAY ')).toBe('btc news today')
    expect(normalizeCandidateTitle('   ')).toBeUndefined()
  })

  it('URL 相同 → 返回原候选实际状态与 dedupeKind=url；不新建、不写 decision', () => {
    const { database, store, state } = seeded()
    const first = accepted(database, store, state, 'url-1', {
      text: '第一条', url: 'https://www.example.com/a/?utm_source=feed&x=2&y=1'
    })
    const before = { candidates: countOf(database, 'we_media_candidate'), decisions: countOf(database, 'we_media_candidate_decision') }
    const dup = store.submitCandidate({
      pool: 'material', contentKind: 'link', text: '另一段文字',
      url: 'https://example.com/a?y=1&x=2', title: '不同标题',
      providerKind: 'agent', providerId: 'intelligence', providerLabel: '申猴',
      sourceKind: 'news', sourceRef: 'url-2', sourceLabel: 'other', idempotencyKey: 'url-2'
    })
    expect(dup).toMatchObject({
      ok: true, idempotent: true, dedupeKind: 'url', candidate: { id: first, status: 'pooled' }
    })
    expect(countOf(database, 'we_media_candidate')).toBe(before.candidates)
    expect(countOf(database, 'we_media_candidate_decision')).toBe(before.decisions)
  })

  it('标题规范化相同 → dedupeKind=title；x-post 生成型标题不参与标题键（只用 URL 键）', () => {
    const { database, store, state } = seeded()
    const first = accepted(database, store, state, 't-1', { title: '  Samsung   Q4 展望 ', text: '旧素材' })
    const dup = store.submitCandidate({
      pool: 'material', contentKind: 'text', text: '换来源转述',
      title: 'ＳＡＭＳＵＮＧ Q4 展望', providerKind: 'agent', providerId: 'intelligence', providerLabel: '申猴',
      sourceKind: 'news', sourceRef: 't-2', sourceLabel: 'other', idempotencyKey: 't-2'
    })
    expect(dup).toMatchObject({ ok: true, idempotent: true, dedupeKind: 'title', candidate: { id: first } })

    const blogA = accepted(database, store, state, 'x-1', {
      pool: 'view', contentKind: 'link', title: '@Cobie 的博主帖（观点）', text: '观点 A',
      url: 'https://x.com/Cobie/status/1', sourceKind: 'external', sourceRef: 'x-post:x-1'
    })
    const blogB = store.submitCandidate({
      pool: 'view', contentKind: 'link', title: '@Cobie 的博主帖（观点）', text: '观点 B',
      url: 'https://x.com/Cobie/status/2', providerKind: 'agent', providerId: 'intelligence', providerLabel: '申猴',
      sourceKind: 'external', sourceRef: 'x-post:x-2', sourceLabel: '@Cobie', idempotencyKey: 'x-2'
    })
    expect(blogB).toMatchObject({ ok: true, idempotent: false })
    expect(blogB.ok && blogB.candidate.id).not.toBe(blogA)
    // 同 URL 的博主帖仍按 URL 键命中。
    const blogDup = store.submitCandidate({
      pool: 'view', contentKind: 'link', title: '@Cobie 的博主帖（观点）', text: '观点 A2',
      url: 'https://x.com/Cobie/status/1', providerKind: 'agent', providerId: 'intelligence', providerLabel: '申猴',
      sourceKind: 'external', sourceRef: 'x-post:x-3', sourceLabel: '@Cobie', idempotencyKey: 'x-3'
    })
    expect(blogDup).toMatchObject({ ok: true, idempotent: true, dedupeKind: 'url', candidate: { id: blogA } })
  })

  it('eventKey 只存作上下文线索，不作硬幂等/去重键', () => {
    const { database, store, state } = seeded()
    const a = accepted(database, store, state, 'e-1', { eventKey: 'evt-1', text: '事件第一版', title: '标题A', url: 'https://example.com/e1' })
    const b = accepted(database, store, state, 'e-2', { eventKey: 'evt-1', text: '事件新进展', title: '标题B', url: 'https://example.com/e2' })
    expect(a).not.toBe(b)
    expect(store.candidateDetail(a)?.eventKey).toBe('evt-1')
    expect(store.candidateDetail(b)?.eventKey).toBe('evt-1')
  })
})

describe('decide_post_candidate 结构化去重（§9.10.2）', () => {
  it('reject + duplicateOf：当前 rejected 且留指针/relation；目标不动；池不显示、详情可查', () => {
    const { database, store, state } = seeded()
    const original = accepted(database, store, state, 'orig', { title: '原事实', text: '原事实正文' })
    const dupId = submit(store, state, 'dup', { title: '重复事实', text: '转述' })
    claim(database, dupId, 'sess-dup')
    expect(store.decideCandidate({
      candidateId: dupId, sessionId: 'sess-dup', outcome: 'reject', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'unwritable',
      validityKind: 'none', reason: '同题重复于 orig', duplicateOf: original
    })).toEqual({ ok: true, status: 'rejected' })
    const detail = store.candidateDetail(dupId)!
    expect(detail).toMatchObject({ status: 'rejected', duplicateOfCandidateId: original })
    expect(detail.recentDecision).toMatchObject({
      kind: 'gate', outcome: 'reject', relation: 'duplicate-of', relatedCandidateId: original
    })
    expect(store.candidateBoard().pools.material.items.some((row) => row.id === dupId)).toBe(false)
    expect(store.candidateDetail(original)?.status).toBe('pooled')
  })

  it('accept + supersedesId：同事务旧 pooled→discarded+superseded_by+decision；旧条离开池/不可挑/详情可查', () => {
    const { database, store, state } = seeded()
    const oldId = accepted(database, store, state, 'old', { title: '旧事件', text: '旧事实', url: 'https://example.com/old-event' })
    const newId = submit(store, state, 'new', { title: '新事件新进展', text: '新事实', url: 'https://example.com/new-event' })
    claim(database, newId, 'sess-new')
    expect(store.decideCandidate({
      candidateId: newId, sessionId: 'sess-new', outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable',
      validityKind: 'none', reason: '同事件有新进展', supersedesId: oldId
    })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    const current = store.candidateDetail(newId)!
    expect(current).toMatchObject({ status: 'pooled', supersedesCandidateId: oldId })
    expect(current.recentDecision).toMatchObject({ outcome: 'accept', relation: 'supersedes', relatedCandidateId: oldId })
    const old = store.candidateDetail(oldId)!
    expect(old).toMatchObject({ status: 'discarded', supersededByCandidateId: newId })
    expect(old.statusReason).toContain(newId)
    expect(old.decisions.at(-1)).toMatchObject({
      kind: 'discard', fromStatus: 'pooled', toStatus: 'discarded', outcome: 'superseded',
      relation: 'superseded-by', relatedCandidateId: newId, decidedByKind: 'agent',
      decidedBy: 'zodiac-snake', sessionId: 'sess-new'
    })
    expect(store.candidateBoard().pools.material.items.map((row) => row.id)).toEqual([newId])
    expect(store.pickCandidateDirect({ candidateId: oldId })).toEqual({ ok: false, reason: 'gone' })
    expect(store.candidateDetail(oldId)?.status).toBe('discarded')
  })

  it('形状校验：both/self/outcome 不配 → invalid-shape 具名 detail；目标非法 → dedupe-target-invalid 且当前仍 pending_gate', () => {
    const { database, store, state } = seeded()
    const target = accepted(database, store, state, 'target', { title: 'T1' })
    const viewTarget = accepted(database, store, state, 'target-view', { pool: 'view', title: 'V1', sourceKind: 'external' })
    const id = submit(store, state, 'cur', { title: 'C1' })
    claim(database, id, 'sess-c')
    const rejectBase = { candidateId: id, sessionId: 'sess-c', outcome: 'reject' as const, score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'unwritable' as const, validityKind: 'none' as const, reason: '重复' }
    const acceptBase = { candidateId: id, sessionId: 'sess-c', outcome: 'accept' as const, score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable' as const, validityKind: 'none' as const, reason: '新进展' }
    expect(store.decideCandidate({ ...rejectBase, duplicateOf: target, supersedesId: target })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'dedupe-both' })
    expect(store.decideCandidate({ ...rejectBase, duplicateOf: id })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'dedupe-self' })
    expect(store.decideCandidate({ ...acceptBase, duplicateOf: target })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'duplicateOf-outcome' })
    expect(store.decideCandidate({ ...rejectBase, supersedesId: target })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'supersedesId-outcome' })
    expect(store.decideCandidate({ ...rejectBase, duplicateOf: 'missing' })).toMatchObject({ ok: false, reason: 'dedupe-target-invalid' })
    expect(store.decideCandidate({ ...rejectBase, duplicateOf: viewTarget })).toMatchObject({ ok: false, reason: 'dedupe-target-invalid' })
    expect(store.decideCandidate({ ...acceptBase, supersedesId: viewTarget })).toMatchObject({ ok: false, reason: 'dedupe-target-invalid' })
    // 对仍 pending_gate 的候选 duplicateOf 目标不合法；会话未消费、当前仍 pending_gate。
    const pendingTarget = submit(store, state, 'pending-target', { title: 'P1' })
    expect(store.decideCandidate({ ...rejectBase, duplicateOf: pendingTarget })).toMatchObject({ ok: false, reason: 'dedupe-target-invalid' })
    expect(store.candidateDetail(id)).toMatchObject({ status: 'pending_gate' })
    expect(store.decideCandidate(rejectBase)).toEqual({ ok: true, status: 'rejected' })
  })

  it('幂等/冲突/异会话：同会话同结论同关系重放 idempotent；异结论 conflict；异会话 session-mismatch', () => {
    const { database, store, state } = seeded()
    const target = accepted(database, store, state, 't', { title: 'T2' })
    const id = submit(store, state, 'idem-cur', { title: 'Cur2' })
    claim(database, id, 'sess-i')
    const input = { candidateId: id, sessionId: 'sess-i', outcome: 'reject' as const, score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'unwritable' as const, validityKind: 'none' as const, reason: '重复', duplicateOf: target }
    expect(store.decideCandidate(input)).toEqual({ ok: true, status: 'rejected' })
    const decisionsBefore = countOf(database, 'we_media_candidate_decision')
    expect(store.decideCandidate(input)).toEqual({ ok: true, status: 'rejected', idempotent: true })
    expect(countOf(database, 'we_media_candidate_decision')).toBe(decisionsBefore)
    expect(store.decideCandidate({ ...input, duplicateOf: undefined })).toMatchObject({ ok: false, reason: 'conflict' })
    expect(store.decideCandidate({ ...input, sessionId: 'sess-other' })).toMatchObject({ ok: false, reason: 'session-mismatch' })
    // accept+supersedesId 重放不重复写旧条 discard decision。
    const oldId = accepted(database, store, state, 'sup-old', { title: 'SupOld' })
    const cur2 = accepted(database, store, state, 'sup-new', { title: 'SupNew' })
    // cur2 已 pooled；用新 pending 候选验证同会话重放 accept+supersedesId。
    const pending = submit(store, state, 'sup-cur', { title: 'SupCur' })
    claim(database, pending, 'sess-s')
    const accept = { candidateId: pending, sessionId: 'sess-s', outcome: 'accept' as const, score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable' as const, validityKind: 'none' as const, reason: '新进展', supersedesId: oldId }
    expect(store.decideCandidate(accept)).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    const oldDecisions = store.candidateDetail(oldId)?.decisions.length
    expect(store.decideCandidate(accept)).toEqual({ ok: true, status: 'pooled', idempotent: true })
    expect(store.candidateDetail(oldId)?.decisions.length).toBe(oldDecisions)
  })

  it('supersedeCandidate 清理写口：只改 pooled 同池旧条、system/dedupe-cleanup 留痕、不改 picked/used/他池', () => {
    const { database, store, state } = seeded()
    const oldPooled = accepted(database, store, state, 'clean-old', { title: 'CleanOld' })
    const canonicalPooled = accepted(database, store, state, 'clean-canon', { title: 'CleanCanon' })
    expect(supersedeCandidate(database, {
      oldId: oldPooled, canonicalId: canonicalPooled, reason: '同题重复，保留 canonical', now: state.now
    })).toEqual({ ok: true, oldId: oldPooled, canonicalId: canonicalPooled })
    const old = store.candidateDetail(oldPooled)!
    expect(old).toMatchObject({ status: 'discarded', supersededByCandidateId: canonicalPooled, statusReason: '同题重复，保留 canonical' })
    expect(old.decisions.at(-1)).toMatchObject({
      kind: 'discard', outcome: 'superseded', relation: 'superseded-by', relatedCandidateId: canonicalPooled,
      decidedByKind: 'system', decidedBy: 'dedupe-cleanup'
    })
    expect(store.candidateDetail(canonicalPooled)?.status).toBe('pooled')
    // 已 discarded 的旧条再跑不产生新变更。
    const before = countOf(database, 'we_media_candidate_decision')
    expect(supersedeCandidate(database, { oldId: oldPooled, canonicalId: canonicalPooled, reason: '重跑', now: state.now }).ok).toBe(false)
    expect(countOf(database, 'we_media_candidate_decision')).toBe(before)
    // 跨池/非 pooled 旧条拒绝。
    const viewCanonical = accepted(database, store, state, 'clean-view', { pool: 'view', title: 'CleanView', sourceKind: 'external' })
    expect(supersedeCandidate(database, { oldId: canonicalPooled, canonicalId: viewCanonical, reason: '跨池', now: state.now }))
      .toMatchObject({ ok: false, reason: 'dedupe-target-invalid' })
    expect(store.candidateDetail(canonicalPooled)?.status).toBe('pooled')
  })

  it('迁移：旧库候选/decision 缺新列时原地补列 + 建 dedupe 表，幂等且旧行仍可读', () => {
    const { database, store, state } = seeded()
    const id = accepted(database, store, state, 'mig', { title: '迁移候选' })
    database.exec('alter table we_media_candidate drop column duplicate_of_candidate_id')
    database.exec('alter table we_media_candidate drop column supersedes_candidate_id')
    database.exec('alter table we_media_candidate drop column superseded_by_candidate_id')
    database.exec('alter table we_media_candidate drop column event_key')
    database.exec('alter table we_media_candidate_decision drop column related_candidate_id')
    database.exec('alter table we_media_candidate_decision drop column relation')
    database.exec('drop table we_media_candidate_dedupe')
    createCandidateSchema(database)
    const candidateCols = (database.prepare('pragma table_info(we_media_candidate)').all() as Array<{ name: string }>).map((row) => row.name)
    expect(candidateCols).toEqual(expect.arrayContaining(['duplicate_of_candidate_id', 'supersedes_candidate_id', 'superseded_by_candidate_id', 'event_key']))
    const decisionCols = (database.prepare('pragma table_info(we_media_candidate_decision)').all() as Array<{ name: string }>).map((row) => row.name)
    expect(decisionCols).toEqual(expect.arrayContaining(['related_candidate_id', 'relation']))
    expect(database.prepare("select name from sqlite_master where type='table' and name='we_media_candidate_dedupe'").get()).toBeDefined()
    expect(store.candidateDetail(id)).toMatchObject({ status: 'pooled', title: '迁移候选' })
    expect(() => createCandidateSchema(database)).not.toThrow()
  })
})
