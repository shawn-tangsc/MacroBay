import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createPublishBoardStore } from './publishBoardStore'

const NOW = 60_000_000_000
const HOUR = 3_600_000

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(database, () => state.now)
  return { database, store, state }
}

function rowOf(database: DatabaseSync, id: string): { state: string; updated_at: number } {
  return database.prepare('select state, updated_at from publish_post where id = ?').get(id) as { state: string; updated_at: number }
}

function countOf(database: DatabaseSync, table: string): number {
  return Number((database.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n)
}

function submitted(
  store: ReturnType<typeof createPublishBoardStore>,
  state: { now: number },
  key: string
): string {
  state.now += 1_000
  const result = store.submitCandidate({
    pool: 'material', contentKind: 'text', text: `候选 ${key}`,
    providerKind: 'agent', providerId: 'intelligence', providerLabel: '申猴',
    sourceKind: 'news', sourceRef: key, sourceLabel: key, idempotencyKey: key
  })
  if (!result.ok) throw new Error(result.detail)
  return result.candidate.id
}

describe('启动对账：空壳在编稿', () => {
  it('空壳 writing（唯一版本 title/body 皆空）→ discarded，updated_at 记为当前时刻；记录/版本不删', () => {
    const { database, store, state } = seeded()
    store.openPost({ id: 'postgen:empty', at: 1_000 })
    state.now = NOW
    expect(store.reconcileEmptyWritingPosts()).toEqual({ discarded: ['postgen:empty'], released: 0 })
    expect(rowOf(database, 'postgen:empty')).toEqual({ state: 'discarded', updated_at: NOW })
    expect(countOf(database, 'publish_post')).toBe(1)
    expect(countOf(database, 'publish_post_version')).toBe(1)
  })

  it('有内容的 writing 不碰（只有标题、只有正文、历史版本有内容都算有内容）', () => {
    const { database, store, state } = seeded()
    store.openPost({ id: 'postgen:title', at: 1_000 })
    store.fillOpenedVersion({
      postId: 'postgen:title', version: 1, title: '有标题', bodyJson: '[]', bodyText: '', contentHash: 'h1', origin: 'writer', editor: 'writer'
    })
    store.openPost({ id: 'postgen:body', at: 2_000 })
    store.fillOpenedVersion({
      postId: 'postgen:body', version: 1, title: '', bodyJson: JSON.stringify({ paragraphs: ['有正文'] }), bodyText: '有正文', contentHash: 'h2', origin: 'writer', editor: 'writer'
    })
    store.openPost({ id: 'postgen:old-version', at: 3_000 })
    store.appendVersion({
      postId: 'postgen:old-version', version: 2, title: '', bodyJson: JSON.stringify({ paragraphs: ['旧版写过'] }), bodyText: '旧版写过', contentHash: 'h3', origin: 'writer', editor: 'writer'
    })
    state.now = NOW
    expect(store.reconcileEmptyWritingPosts()).toEqual({ discarded: [], released: 0 })
    expect(rowOf(database, 'postgen:title')).toEqual({ state: 'writing', updated_at: 1_000 })
    expect(rowOf(database, 'postgen:body')).toEqual({ state: 'writing', updated_at: 2_000 })
    expect(rowOf(database, 'postgen:old-version').state).toBe('writing')
  })

  it('非 writing 状态一律不碰（review / ready / published 即使是空壳）', () => {
    const { database, store, state } = seeded()
    for (const id of ['postgen:review', 'postgen:ready', 'postgen:published']) {
      store.openPost({ id, at: 1_000 })
    }
    database.prepare("update publish_post set state = 'review' where id = 'postgen:review'").run()
    database.prepare("update publish_post set state = 'ready' where id = 'postgen:ready'").run()
    database.prepare("update publish_post set state = 'published' where id = 'postgen:published'").run()
    state.now = NOW
    expect(store.reconcileEmptyWritingPosts()).toEqual({ discarded: [], released: 0 })
    expect(rowOf(database, 'postgen:review').state).toBe('review')
    expect(rowOf(database, 'postgen:ready').state).toBe('ready')
    expect(rowOf(database, 'postgen:published').state).toBe('published')
  })

  it('挂着 picked 候选的空壳单：候选回 pooled（未过期）/ expired（已过期）并留痕，帖子收口', () => {
    const { database, store, state } = seeded()
    const back = (() => {
      const id = submitted(store, state, 'back')
      database.prepare('update we_media_candidate set gate_session_id = ? where id = ?').run('sess-back', id)
      const decision = store.decideCandidate({
        candidateId: id, sessionId: 'sess-back', outcome: 'accept', score: { audience: 3, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 }, canWrite: 'writable',
        validityKind: 'none', reason: '可以写'
      })
      if (!decision.ok) throw new Error(decision.reason)
      return id
    })()
    const expiring = (() => {
      const id = submitted(store, state, 'expiring')
      database.prepare('update we_media_candidate set gate_session_id = ? where id = ?').run('sess-expiring', id)
      const decision = store.decideCandidate({
        candidateId: id, sessionId: 'sess-expiring', outcome: 'accept', score: { audience: 3, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 }, canWrite: 'writable',
        validityKind: 'until_next_release', validUntil: NOW + 2 * HOUR, reason: '可以写'
      })
      if (!decision.ok) throw new Error(decision.reason)
      return id
    })()
    const pass = store.issuePickPass('gate-accept')
    const moved = store.pickCandidates({ pickPass: pass.pass, primaryMaterialId: back })
    expect(moved.ok).toBe(true)
    const pass2 = store.issuePickPass('gate-accept')
    const moved2 = store.pickCandidates({ pickPass: pass2.pass, primaryMaterialId: expiring })
    expect(moved2.ok).toBe(true)
    store.openPostForCandidate({ id: 'postgen:shell', originRef: back })
    expect(store.attachPickedPost({ postId: 'postgen:shell', candidateIds: [back, expiring] })).toBe(2)
    state.now = NOW + 3 * HOUR
    const beforeDecisions = countOf(database, 'we_media_candidate_decision')
    expect(store.reconcileEmptyWritingPosts()).toEqual({ discarded: ['postgen:shell'], released: 2 })
    expect(rowOf(database, 'postgen:shell').state).toBe('discarded')
    expect(store.candidateDetail(back)).toMatchObject({ status: 'pooled' })
    expect(store.candidateDetail(back)?.recentDecision).toMatchObject({ kind: 'unassign', decidedBy: 'run-ended' })
    expect(store.candidateDetail(expiring)).toMatchObject({ status: 'expired' })
    expect(store.candidateDetail(expiring)?.recentDecision).toMatchObject({ kind: 'expire', decidedBy: 'run-ended-expired' })
    expect(countOf(database, 'we_media_candidate')).toBe(2)
    expect(countOf(database, 'we_media_candidate_decision')).toBe(beforeDecisions + 2)
    expect(countOf(database, 'publish_post_version')).toBe(1)
  })

  it('幂等：重跑不再收口、不再写候选留痕、updated_at 不变', () => {
    const { database, store, state } = seeded()
    store.openPost({ id: 'postgen:empty', at: 1_000 })
    state.now = NOW
    expect(store.reconcileEmptyWritingPosts()).toEqual({ discarded: ['postgen:empty'], released: 0 })
    const afterFirst = { ...rowOf(database, 'postgen:empty'), decisions: countOf(database, 'we_media_candidate_decision') }
    state.now = NOW + 5 * HOUR
    expect(store.reconcileEmptyWritingPosts()).toEqual({ discarded: [], released: 0 })
    expect({ ...rowOf(database, 'postgen:empty'), decisions: countOf(database, 'we_media_candidate_decision') }).toEqual(afterFirst)
    expect(afterFirst.updated_at).toBe(NOW)
  })
})
