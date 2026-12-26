import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createPublishBoardStore } from './publishBoardStore'

const NOW = 40_000_000_000
const HOUR = 3_600_000

function seeded() {
  const db = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(db, () => state.now)
  return { db, store, state }
}

function acceptedCandidate(store: ReturnType<typeof createPublishBoardStore>, key: string): string {
  const submitted = store.submitCandidate({
    pool: 'material', contentKind: 'text', text: `候选 ${key}`,
    providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
    sourceKind: 'analysis', sourceRef: `topic:${key}`, sourceLabel: key, idempotencyKey: `ready-${key}`
  })
  if (!submitted.ok) throw new Error(submitted.detail)
  const id = submitted.candidate.id
  store.claimNextPendingGate(`sess-${key}`)
  const result = store.decideCandidate({
    candidateId: id, sessionId: `sess-${key}`, outcome: 'accept', canWrite: 'writable',
    validityKind: 'duration', validityHours: 12,
    score: { audience: 4, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 }
  })
  if (!result.ok) throw new Error(result.reason)
  return id
}

describe('§9.34 成稿写口 markPostReadyOf', () => {
  it('writing → ready：补当前版本、不写 attempt、候选同一步标 used（post-ready）并离池；列表计数含 ready', () => {
    const { db, store } = seeded()
    const postId = 'postgen:巳蛇 · 生成帖子 · 成稿测试 01:00:00@2026-12-26T01:00:00.000Z'
    const candidateId = acceptedCandidate(store, 'ready-a')
    db.prepare("update we_media_candidate set status = 'picked', status_at = ? where id = ?").run(NOW, candidateId)
    store.openPostForCandidate({ id: postId, originRef: candidateId })
    store.attachPickedPost({ postId, candidateIds: [candidateId] })
    const title = '成稿标题：谁做了什么，代价是什么'
    const body = '稿'.repeat(220)
    expect(store.markPostReadyOf({ postId, title, body, at: NOW })).toBe('ready')
    const post = store.getPost(postId)!
    expect(post).toMatchObject({ state: 'ready', boardState: 'ready', bodyChars: 220 })
    expect(post.version.title).toBe(title)
    expect(post.version.bodyText).toBe(body)
    expect(store.attemptsOf(postId)).toHaveLength(0)
    expect(store.candidateDetail(candidateId)).toMatchObject({ status: 'used' })
    const decisions = store.candidateDetail(candidateId)!.decisions
    expect(decisions.at(-1)).toMatchObject({ outcome: 'post-ready', decidedBy: 'post-ready' })
    expect(store.candidateBoard().pools.material.items.some((row) => row.id === candidateId)).toBe(false)
    const list = store.listBoardPosts()
    expect(list.counts).toEqual({ drafting: 0, ready: 1, published: 0 })
    expect(list.rows.map((row) => [row.postId, row.boardState])).toEqual([[postId, 'ready']])
  })

  it('无效成品/占位标题被拒；已发布日期不回退；行不存在建 ready 行', () => {
    const { store } = seeded()
    const postId = 'postgen:group-ready@2026-12-26T00:00:00.000Z'
    store.openPost({ id: postId, at: NOW - HOUR })
    expect(store.markPostReadyOf({ postId, title: '标题候选', body: '稿'.repeat(220), at: NOW })).toBe('invalid')
    expect(store.getPost(postId)?.state).toBe('writing')
    expect(store.markPostReadyOf({ postId, title: '有效标题', body: '太短', at: NOW })).toBe('invalid')

    const absentId = 'postgen:absent-ready@2026-12-26T00:00:00.000Z'
    expect(store.markPostReadyOf({ postId: absentId, title: '新成稿标题', body: '稿'.repeat(220), at: NOW })).toBe('ready')
    expect(store.getPost(absentId)).toMatchObject({ state: 'ready', boardState: 'ready' })

    store.createPost({ id: 'post-pub', originKind: 'reader', state: 'published', now: NOW })
    store.appendVersion({
      postId: 'post-pub', version: 1, title: '已发标题', bodyJson: '[]', bodyText: '已发正文',
      contentHash: 'h', origin: 'writer', editor: 'writer', now: NOW
    })
    expect(store.markPostReadyOf({ postId: 'post-pub', title: '新标题', body: '稿'.repeat(220), at: NOW })).toBe('already-published')
    expect(store.getPost('post-pub')?.state).toBe('published')
  })

  it('无成帖结束只移出 writing；成稿（ready）与已发（published）不被清成 discarded', () => {
    const { store } = seeded()
    const readyId = 'postgen:protected-ready@2026-12-26T00:00:00.000Z'
    const writingId = 'postgen:plain-writing@2026-12-26T00:00:00.000Z'
    store.openPost({ id: readyId, at: NOW })
    store.openPost({ id: writingId, at: NOW })
    expect(store.markPostReadyOf({ postId: readyId, title: '成稿标题：谁做了什么，代价是什么', body: '稿'.repeat(220), at: NOW })).toBe('ready')
    expect(store.closePostWithoutPublish({ postId: readyId, state: 'discarded' })).toBe('updated')
    expect(store.closePostWithoutPublish({ postId: writingId, state: 'discarded' })).toBe('updated')
    expect(store.getPost(readyId)?.state).toBe('ready')
    expect(store.getPost(writingId)?.state).toBe('discarded')
    expect(store.listBoardPosts().counts).toEqual({ drafting: 0, ready: 1, published: 0 })
  })

  it('§102 合成占位群单号：开单不写 group_name，不新建假成稿行，已有行成稿时清掉占位群名', () => {
    const { db, store } = seeded()
    const fakeId = 'postgen:小道童兜底 · 2026-12-26T05:35:38.211Z@2026-12-26T05:35:38.214Z'
    expect(store.openPost({ id: fakeId, at: NOW })).toBe('opened')
    const opened = db.prepare('select group_name from publish_post where id = ?').get(fakeId) as { group_name: string | null }
    expect(opened.group_name).toBeNull()

    const absentFake = 'postgen:小道童兜底 · 2026-12-26T06:00:00.000Z@2026-12-26T06:00:00.000Z'
    expect(store.markPostReadyOf({
      postId: absentFake, title: '成稿标题：谁做了什么，代价是什么', body: '稿'.repeat(220), at: NOW
    })).toBe('invalid')
    expect(store.getPost(absentFake)).toBeNull()
    expect((db.prepare('select count(*) as n from publish_post where id = ?').get(absentFake) as { n: number }).n).toBe(0)

    db.prepare('update publish_post set group_name = ? where id = ?').run('小道童兜底 · 2026-12-26T05:35:38.211Z', fakeId)
    expect(store.markPostReadyOf({
      postId: fakeId, title: '成稿标题：谁做了什么，代价是什么', body: '稿'.repeat(220), at: NOW
    })).toBe('ready')
    const ready = db.prepare('select state, group_name from publish_post where id = ?').get(fakeId) as { state: string; group_name: string | null }
    expect(ready.state).toBe('ready')
    expect(ready.group_name).toBeNull()
  })
})
