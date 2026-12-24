import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { createPublishBoardStore } from './publishBoardStore'
import { createCandidateToolPort, setCandidateToolPort } from '../candidates/candidateToolPorts'
import { handleListPostCandidateContext } from '../candidates/toolHandlers'
import { registerPostCandidateSourceReadPort, type PostCandidateSourceReadPort } from '../contracts/candidateSourcePort'

const NOW = 50_000_000_000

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

function accept(
  store: ReturnType<typeof createPublishBoardStore>,
  state: { now: number },
  key: string,
  overrides: Readonly<Record<string, unknown>> = {}
): string {
  const id = submit(store, state, key, overrides)
  const claimed = store.claimNextPendingGate(`sess-${key}`)
  expect(claimed?.candidate.id).toBe(id)
  const result = store.decideCandidate({
    candidateId: id, sessionId: `sess-${key}`, outcome: 'accept', score: { audience: 3, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 }, canWrite: 'writable',
    validityKind: 'none', reason: '可写'
  })
  if (!result.ok) throw new Error(result.reason)
  return id
}

function reject(
  store: ReturnType<typeof createPublishBoardStore>,
  state: { now: number },
  key: string
): string {
  const id = submit(store, state, key, { pool: 'view', sourceKind: 'external' })
  const claimed = store.claimNextPendingGate(`sess-${key}`)
  expect(claimed?.candidate.id).toBe(id)
  const result = store.decideCandidate({
    candidateId: id, sessionId: `sess-${key}`, outcome: 'reject', score: { audience: 3, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 }, canWrite: 'unwritable',
    validityKind: 'none', reason: '不写'
  })
  if (!result.ok) throw new Error(result.reason)
  return id
}

function post(
  store: ReturnType<typeof createPublishBoardStore>,
  state: { now: number },
  id: string,
  postState: 'writing' | 'review' | 'ready' | 'published' | 'discarded',
  title: string,
  bodyText: string
): void {
  state.now += 1_000
  store.createPost({ id, originKind: 'news', originRef: `ref-${id}`, state: postState, now: state.now })
  store.appendVersion({
    postId: id, version: 1, title, bodyJson: JSON.stringify({ paragraphs: [bodyText] }), bodyText,
    contentHash: `hash-${id}`, origin: 'writer', editor: 'writer', now: state.now
  })
}

afterEach(() => { setCandidateToolPort(undefined); registerPostCandidateSourceReadPort(undefined) })

describe('初评/挑选同题上下文 readCandidateContext（§9.10.1）', () => {
  it('gate 模式：只读校验会话，返回 self（无 gateSessionId/全文）+ 默认三区；池排除 rejected/过期/自身，preview≤160', () => {
    const { store, state } = seeded()
    const longMaterial = accept(store, state, 'long', { text: '甲'.repeat(200), title: '长素材', url: 'https://example.com/long', eventKey: 'evt-9', sourceRef: 'square-hot-topic:slug-hot', sourceKind: 'analysis' })
    const viewPooled = accept(store, state, 'view-pool', { pool: 'view', sourceKind: 'external', title: '观点', text: '短观点' })
    const rejected = reject(store, state, 'rejected')
    const self = submit(store, state, 'self', { text: '当前待初读全文不应出现在上下文', title: '当前候选' })
    const claimed = store.claimNextPendingGate('sess-gate')
    expect(claimed?.candidate.id).toBe(self)

    const out = store.candidateContext({ gateSessionId: 'sess-gate', candidateId: self })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.mode).toBe('gate')
    expect(out.self).toMatchObject({ id: self, pool: 'material', title: '当前候选', providerLabel: '申猴' })
    expect(JSON.stringify(out)).not.toContain('gateSessionId')
    expect(JSON.stringify(out)).not.toContain('sess-gate')
    const pool = out.sections.pool!
    expect(pool.total).toBe(2)
    expect(pool.items.map((item) => item.id).sort()).toEqual([longMaterial, viewPooled].sort())
    const longItem = pool.items.find((item) => item.id === longMaterial)!
    expect(longItem.textPreview).toHaveLength(160)
    expect(longItem.textPreview).toBe('甲'.repeat(160))
    expect(longItem).toMatchObject({ title: '长素材', url: 'https://example.com/long', eventKey: 'evt-9', sourceRef: 'square-hot-topic:slug-hot', status: 'pooled' })
    expect(JSON.stringify(out)).not.toContain('甲'.repeat(161))
    expect(pool.items.some((item) => item.id === rejected)).toBe(false)
    expect(pool.items.some((item) => item.id === self)).toBe(false)

    expect(store.candidateContext({ gateSessionId: 'wrong', candidateId: self }))
      .toMatchObject({ ok: false, reason: 'session-mismatch' })
    expect(store.candidateContext({ gateSessionId: 'sess-gate', candidateId: 'missing' }))
      .toMatchObject({ ok: false, reason: 'not-found' })
    expect(store.candidateContext({ gateSessionId: 'sess-gate', candidateId: longMaterial }))
      .toMatchObject({ ok: false, reason: 'conflict', currentStatus: 'pooled' })
    expect(store.candidateContext({ gateSessionId: 'sess-gate', candidateId: self, pickPass: 'both' }))
      .toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'auth' })
    expect(store.candidateContext({})).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'auth-required' })
    expect(store.candidateContext({ gateSessionId: 'sess-gate' })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'gate-auth-required' })
  })

  it('active 覆盖 writing/review/ready（boardState 映射），published 只列已发，preview≤160；不含 discarded/其它状态', () => {
    const { store, state } = seeded()
    post(store, state, 'post-writing', 'writing', '在编标题', '编'.repeat(200))
    post(store, state, 'post-review', 'review', '审中标题', '审正文')
    post(store, state, 'post-ready', 'ready', '待发标题', '待正文')
    post(store, state, 'post-pub', 'published', '已发标题', '已发正文'.repeat(40))
    post(store, state, 'post-discard', 'discarded', '不发标题', '不发正文')
    const self = submit(store, state, 'self2', { text: '待读' })
    store.claimNextPendingGate('sess-ctx')
    const out = store.candidateContext({ gateSessionId: 'sess-ctx', candidateId: self })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    const active = out.sections.active!
    expect(active.total).toBe(3)
    expect(active.items.map((item) => item.postId)).toEqual(['post-ready', 'post-review', 'post-writing'])
    expect(active.items[0]).toMatchObject({ state: 'ready', boardState: 'reviewable' })
    expect(active.items[1]).toMatchObject({ state: 'review', boardState: 'reviewable' })
    expect(active.items[2]).toMatchObject({ state: 'writing', boardState: 'drafting', originKind: 'news', originRef: 'ref-post-writing' })
    expect(active.items[2]!.textPreview).toHaveLength(160)
    const published = out.sections.published!
    expect(published.total).toBe(1)
    expect(published.items[0]).toMatchObject({ postId: 'post-pub', title: '已发标题', originKind: 'news' })
    expect(published.items[0]!.textPreview).toHaveLength(160)
    expect(JSON.stringify(out)).not.toContain('不发标题')
    expect(JSON.stringify(out)).not.toContain('编'.repeat(161))
    expect(JSON.stringify(out)).not.toContain('已发正文'.repeat(41))
  })

  it('分页：limit 默认 50 上限 100、section+cursor 翻页到无 nextCursor、total 不变；坏 cursor/缺 section 拒绝', () => {
    const { store, state } = seeded()
    const ids = [1, 2, 3].map((n) => accept(store, state, `page-${n}`, { text: `分页素材 ${n}` }))
    const self = submit(store, state, 'page-self', { text: '待读' })
    store.claimNextPendingGate('sess-page')
    const first = store.candidateContext({ gateSessionId: 'sess-page', candidateId: self, section: 'pool', limit: 2 })
    expect(first.ok).toBe(true)
    if (!first.ok) return
    const pool = first.sections.pool!
    expect(pool.total).toBe(3)
    expect(pool.items).toHaveLength(2)
    expect(pool.nextCursor).toBeDefined()
    expect(first.sections.active).toBeUndefined()
    expect(first.sections.published).toBeUndefined()
    const second = store.candidateContext({
      gateSessionId: 'sess-page', candidateId: self, section: 'pool', cursor: pool.nextCursor, limit: 2
    })
    expect(second.ok).toBe(true)
    if (!second.ok) return
    const page2 = second.sections.pool!
    expect(page2.total).toBe(3)
    expect(page2.items).toHaveLength(1)
    expect(page2.nextCursor).toBeUndefined()
    expect([...pool.items, ...page2.items].map((item) => item.id).sort()).toEqual(ids.sort())
    expect(store.candidateContext({ gateSessionId: 'sess-page', candidateId: self, cursor: 'x', section: 'pool' }))
      .toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'cursor' })
    expect(store.candidateContext({ gateSessionId: 'sess-page', candidateId: self, cursor: pool.nextCursor }))
      .toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'cursor-requires-section' })
    expect(store.candidateContext({ gateSessionId: 'sess-page', candidateId: self, section: 'active', cursor: pool.nextCursor }))
      .toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'cursor' })
    expect(store.candidateContext({ gateSessionId: 'sess-page', candidateId: self, limit: 0 }))
      .toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'limit' })
    // 上限 100：101 请求按 100 截（此处 3 条全部返回且无 nextCursor）。
    expect(store.candidateContext({ gateSessionId: 'sess-page', candidateId: self, section: 'pool', limit: 101 }))
      .toMatchObject({ ok: true, sections: { pool: { total: 3 } } })
  })

  it('pick 模式：pass 校验（缺/已用/过期）；默认只回 active+published，显式 section=pool 可取紧凑池；不返回凭据', () => {
    const { store, state } = seeded()
    accept(store, state, 'pick-pool', { text: '可用于挑选' })
    post(store, state, 'pick-pub', 'published', '已发', '已发正文')
    const pass = store.issuePickPass('user-button')
    const out = store.candidateContext({ pickPass: pass.pass })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.mode).toBe('pick')
    expect(out.self).toBeUndefined()
    expect(out.sections.pool).toBeUndefined()
    expect(out.sections.active?.total).toBe(0)
    expect(out.sections.published?.total).toBe(1)
    expect(JSON.stringify(out)).not.toContain(pass.pass)
    const explicit = store.candidateContext({ pickPass: pass.pass, section: 'pool' })
    expect(explicit).toMatchObject({ ok: true, mode: 'pick', sections: { pool: { total: 1 } } })
    expect(store.candidateContext({ pickPass: 'missing' })).toMatchObject({ ok: false, reason: 'pass-missing' })
    store.invalidatePickPass(pass.pass)
    expect(store.candidateContext({ pickPass: pass.pass })).toMatchObject({ ok: false, reason: 'pass-used' })
    const pass2 = store.issuePickPass('user-button')
    state.now += 31 * 60_000
    expect(store.candidateContext({ pickPass: pass2.pass })).toMatchObject({ ok: false, reason: 'pass-expired' })
  })

  it('handler 形状校验与鉴权走同一端口：section/limit 非法、无鉴权、pickPass 透传', async () => {
    const { store, state } = seeded()
    accept(store, state, 'h-pool', { text: '素材' })
    const self = submit(store, state, 'h-self', { text: '待读' })
    store.claimNextPendingGate('sess-h')
    setCandidateToolPort(createCandidateToolPort(store))
    await expect(handleListPostCandidateContext({
      gateSessionId: 'sess-h', candidateId: self, section: 'pool', limit: 1
    })).resolves.toMatchObject({ ok: true, mode: 'gate', sections: { pool: { total: 1 } } })
    await expect(handleListPostCandidateContext({})).resolves.toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'auth-required' })
    await expect(handleListPostCandidateContext({
      gateSessionId: 'sess-h', candidateId: self, pickPass: 'x'
    })).resolves.toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'auth' })
    await expect(handleListPostCandidateContext({ gateSessionId: 'sess-h', candidateId: self, section: 'nope' }))
      .resolves.toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'section' })
    await expect(handleListPostCandidateContext({ gateSessionId: 'sess-h', candidateId: self, limit: '5' }))
      .resolves.toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'limit' })
  })

  it('handler 顶层 hotTopics：available 原样（可与 pool.sourceRef square-hot-topic:slug 对应）；empty/stale 原样；未接线/抛错→unavailable 不转空', async () => {
    const { store, state } = seeded()
    accept(store, state, 'hot-item', {
      text: '热点解读', title: '热点 A', sourceRef: 'square-hot-topic:slug-a', sourceKind: 'analysis', url: 'https://example.com/topic-a'
    })
    const self = submit(store, state, 'hot-self', { text: '待读' })
    store.claimNextPendingGate('sess-hot')
    setCandidateToolPort(createCandidateToolPort(store))
    const board = {
      state: 'available' as const, capturedAt: '2026-12-24T10:00:00.000Z', stale: false,
      items: [{ slug: 'slug-a', topicTag: '热点 A', topicUrl: 'https://example.com/topic-a', rank: 1, discussingCount: 50, rankDelta: 2, discussingDelta: 20, rising: true, postWorthy: true }]
    }
    const portOf = (impl: PostCandidateSourceReadPort['readHotTopicBoard']): PostCandidateSourceReadPort => ({
      readWorthyTopics: async () => ({ state: 'empty', cause: 'no-worthy' }),
      readBloggerPosts: async () => ({ state: 'empty', cause: 'no-posts' }),
      readNewsMaterials: async () => ({ state: 'empty', cause: 'no-judged' }),
      ...(impl === undefined ? {} : { readHotTopicBoard: impl })
    })
    registerPostCandidateSourceReadPort(portOf(async () => board))
    const available = await handleListPostCandidateContext({ gateSessionId: 'sess-hot', candidateId: self, section: 'pool' }) as Record<string, unknown>
    expect(available).toMatchObject({ ok: true, hotTopics: board })
    expect((available.sections as { pool?: { items?: Array<{ sourceRef?: string }> } } | undefined)?.pool?.items?.[0]?.sourceRef)
      .toBe('square-hot-topic:slug-a')
    expect(JSON.stringify(available)).not.toContain('sess-hot')

    registerPostCandidateSourceReadPort(portOf(async () => ({ state: 'empty', cause: 'not-captured' })))
    await expect(handleListPostCandidateContext({ pickPass: 'p' })).resolves.toMatchObject({ ok: false, reason: 'pass-missing' })
    // pick 模式注册一个可用 pass，确认 empty 原样返回不转空。
    const pass = store.issuePickPass('user-button')
    await expect(handleListPostCandidateContext({ pickPass: pass.pass }))
      .resolves.toMatchObject({ ok: true, mode: 'pick', hotTopics: { state: 'empty', cause: 'not-captured' } })
    registerPostCandidateSourceReadPort(portOf(async () => ({ state: 'available', capturedAt: '2026-12-24T10:00:00.000Z', stale: true, items: [] })))
    await expect(handleListPostCandidateContext({ pickPass: pass.pass }))
      .resolves.toMatchObject({ ok: true, hotTopics: { state: 'available', stale: true } })
    registerPostCandidateSourceReadPort(portOf(async () => { throw new Error('hot-db-down') }))
    await expect(handleListPostCandidateContext({ pickPass: pass.pass }))
      .resolves.toMatchObject({ ok: true, hotTopics: { state: 'unavailable', reason: 'hot-db-down' } })
    registerPostCandidateSourceReadPort(portOf(undefined))
    await expect(handleListPostCandidateContext({ pickPass: pass.pass }))
      .resolves.toMatchObject({ ok: true, hotTopics: { state: 'unavailable', reason: 'hot-topic-reader-unwired' } })
    registerPostCandidateSourceReadPort(undefined)
    await expect(handleListPostCandidateContext({ pickPass: pass.pass }))
      .resolves.toMatchObject({ ok: true, hotTopics: { state: 'unavailable', reason: 'hot-topic-reader-unwired' } })
  })
})
