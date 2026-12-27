import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import type { PostGenerationRequest, PostGenerationRunner } from '@platform/ai/agent/capabilities/postGeneration'
import { setPostGenerationRunner } from '@platform/ai/agent/capabilities/postGeneration'
import {
  registerPostCandidateSourceReadPort,
  type PostCandidateSourceReadPort
} from '../contracts/candidateSourcePort'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { setCandidateToolPort, createCandidateToolPort } from './candidateToolPorts'
import { setCandidateJobPort, type CandidateJobPort } from './candidateJobPorts'
import { createCandidateDirectStart } from './candidateDirectStart'

const NOW = Date.now()
const HOUR = 3_600_000
const WORK_KEY = 'postgen:候选·直起单@2026-12-25T00:00:00.000Z'

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(database, () => state.now)
  const enqueued = { gate: 0, pick: 0 }
  const jobPort: CandidateJobPort = {
    enqueueGate: async () => { enqueued.gate += 1 },
    hasInFlightGate: () => false,
    hasPendingGate: () => false,
    claimNextGate: () => null,
    failGate: () => false,
    sweepGateTimeouts: () => ({ requeued: 0, failed: 0 }),
    expireCandidates: () => 0,
    pendingScoreCandidates: () => [],
    hasUnscoredCandidates: () => false,
    activeScoreBatch: () => undefined,
    createScoreBatch: () => undefined,
    discardScoreBatch: () => undefined,
    pendingTimelinessCandidates: () => [],
    hasPendingTimelinessCandidates: () => false,
    activeTimelinessBatch: () => undefined,
    createTimelinessBatch: () => undefined,
    discardTimelinessBatch: () => undefined
  }
  setCandidateToolPort(createCandidateToolPort(store))
  setCandidateJobPort(jobPort)
  return { database, store, state, enqueued }
}

function pooled(
  database: DatabaseSync,
  store: ReturnType<typeof createPublishBoardStore>,
  state: { now: number },
  key: string,
  extra: Record<string, unknown> = {},
  validity: Readonly<{ validUntil?: number }> = {}
): string {
  state.now += 1_000
  const submitted = store.submitCandidate({
    pool: 'material', contentKind: 'text', text: `候选 ${key}`,
    providerKind: 'agent', providerId: 'intelligence', providerLabel: '申猴',
    sourceKind: 'news', sourceRef: `news-${key}`, sourceLabel: key, idempotencyKey: key,
    ...extra
  })
  if (!submitted.ok) throw new Error(submitted.detail)
  const id = submitted.candidate.id
  const claimed = store.claimNextPendingGate(`sess-${key}`)
  expect(claimed?.candidate.id).toBe(id)
  expect(store.decideCandidate({
    candidateId: id, sessionId: `sess-${key}`, outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable',
    validityKind: validity.validUntil === undefined ? 'none' : 'until_next_release',
    ...(validity.validUntil === undefined ? {} : { validUntil: validity.validUntil }),
    reason: '可写'
  })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
  return id
}

function countOf(database: DatabaseSync, table: string): number {
  return Number((database.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n)
}

const flush = async (): Promise<void> => {
  for (let index = 0; index < 5; index += 1) await Promise.resolve()
}

afterEach(() => {
  setPostGenerationRunner(undefined)
  setCandidateToolPort(undefined)
  setCandidateJobPort(undefined)
  registerPostCandidateSourceReadPort(undefined)
})

describe('§9.12 候选卡右键用户点名直起单', () => {
  it('material 成功：CAS picked_by=user + decision(pick,user,context-menu)，不签 pass、不排队；单主内容起单', async () => {
    const { database, store, state, enqueued } = seeded()
    const id = pooled(database, store, state, 'direct-material', {
      title: '主素材标题', userRequest: '用户原话：写短一点', url: 'https://example.com/a'
    })
    const requests: PostGenerationRequest[] = []
    const runner: PostGenerationRunner = (request) => {
      requests.push(request!)
      request?.onStart?.(WORK_KEY)
      return new Promise(() => {})
    }
    setPostGenerationRunner(runner)
    const result = await createCandidateDirectStart()(id)
    expect(result).toEqual({ ok: true, code: 'started' })
    expect(countOf(database, 'we_media_candidate_pick_pass')).toBe(0)
    expect(enqueued).toEqual({ gate: 0, pick: 0 })
    const row = database.prepare('select status, picked_by, picked_post_id from we_media_candidate where id = ?').get(id) as Record<string, unknown>
    expect(row).toMatchObject({ status: 'picked', picked_by: 'user', picked_post_id: WORK_KEY })
    expect(store.candidateDetail(id)?.recentDecision).toMatchObject({
      kind: 'pick', outcome: 'picked', decidedByKind: 'user', decidedBy: 'user', reason: 'context-menu'
    })
    const post = database.prepare('select origin_kind, origin_ref, state from publish_post where id = ?').get(WORK_KEY) as Record<string, unknown>
    expect(post).toMatchObject({ origin_kind: 'candidate', origin_ref: id, state: 'writing' })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({
      originPool: 'material', title: '主素材标题', body: '候选 direct-material',
      url: 'https://example.com/a', source: 'news', itemId: 'news-direct-material'
    })
    expect(requests[0]!.readerMessage).toBeUndefined()
    expect(requests[0]!.seedCandidates).toMatchObject([{
      candidateId: id, pool: 'material', role: 'primary', title: '主素材标题',
      text: '候选 direct-material', url: 'https://example.com/a', userRequest: '用户原话：写短一点',
      gateConclusion: { canWrite: 'writable', validityKind: 'duration', reason: '可写' }
    }])
  })

  it('view 主内容成功：originPool=view/source=external、无 itemId、publishedAt=原帖时刻；11 棒 runner 正常收到', async () => {
    const { database, store, state } = seeded()
    const publishedAt = new Date(NOW - HOUR).toISOString()
    const id = pooled(database, store, state, 'direct-view', {
      pool: 'view', contentKind: 'link', text: '博主观点正文', url: 'https://x.com/a/status/1',
      sourceKind: 'external', sourceRef: 'x-post:1', sourcePublishedAt: Date.parse(publishedAt)
    })
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner((request) => {
      requests.push(request!)
      request?.onStart?.(WORK_KEY)
      return new Promise(() => {})
    })
    const result = await createCandidateDirectStart()(id)
    expect(result).toEqual({ ok: true, code: 'started' })
    expect(requests[0]).toMatchObject({
      originPool: 'view', title: '', body: '博主观点正文', url: 'https://x.com/a/status/1',
      source: 'external', publishedAt
    })
    expect(requests[0]!.itemId).toBeUndefined()
    expect(requests[0]!.seedCandidates).toMatchObject([{
      candidateId: id, pool: 'view', role: 'primary', text: '博主观点正文', url: 'https://x.com/a/status/1',
      gateConclusion: { canWrite: 'writable', validityKind: 'duration', reason: '可写' }
    }])
  })

  it('底线结果：不存在→gone；非 pooled/过期/不可写/空正文无链接→gone/expired/unusable；CAS 后先到者赢', async () => {
    const { database, store, state } = seeded()
    const missing = createCandidateDirectStart()
    setPostGenerationRunner((request) => {
      request?.onStart?.(WORK_KEY)
      return new Promise(() => {})
    })
    expect(await missing('cand-missing')).toEqual({ ok: false, code: 'gone' })

    const first = pooled(database, store, state, 'direct-twice')
    expect(await missing(first)).toEqual({ ok: true, code: 'started' })
    expect(await missing(first)).toEqual({ ok: false, code: 'gone' })
    expect(countOf(database, 'publish_post')).toBe(1)

    const done = pooled(database, store, state, 'direct-used')
    database.prepare("update we_media_candidate set status = 'used' where id = ?").run(done)
    expect(await missing(done)).toEqual({ ok: false, code: 'gone' })

    const expired = pooled(database, store, state, 'direct-expired')
    database.prepare("update we_media_candidate set status = 'expired' where id = ?").run(expired)
    expect(await missing(expired)).toEqual({ ok: false, code: 'expired' })

    const past = pooled(database, store, state, 'direct-past', {}, { validUntil: NOW + HOUR })
    state.now = NOW + 2 * HOUR
    expect(await missing(past)).toEqual({ ok: false, code: 'expired' })

    const unwritable = pooled(database, store, state, 'direct-unwritable')
    database.prepare("update we_media_candidate set can_write = 'unwritable' where id = ?").run(unwritable)
    expect(await missing(unwritable)).toEqual({ ok: false, code: 'unusable' })

    const empty = pooled(database, store, state, 'direct-empty')
    database.prepare("update we_media_candidate set text = '', url = null where id = ?").run(empty)
    expect(await missing(empty)).toEqual({ ok: false, code: 'unusable' })
  })

  it('runner 未接线→not-wired 不动候选；抛错/未 onStart→failed 回 pooled+unassign 无在编单', async () => {
    const { database, store, state, enqueued } = seeded()
    const id = pooled(database, store, state, 'direct-fail')
    setPostGenerationRunner(undefined)
    expect(await createCandidateDirectStart()(id)).toMatchObject({ ok: false, code: 'not-wired' })
    expect(store.candidateDetail(id)).toMatchObject({ status: 'pooled' })
    expect(countOf(database, 'publish_post')).toBe(0)

    for (const runner of [
      (() => { throw new Error('boom') }) as PostGenerationRunner,
      (async () => ({ ok: false, detail: 'rooms-down', seconds: 0 })) as PostGenerationRunner
    ]) {
      setPostGenerationRunner(runner)
      expect(await createCandidateDirectStart()(id)).toMatchObject({ ok: false, code: 'failed' })
      await flush()
      expect(store.candidateDetail(id)).toMatchObject({ status: 'pooled' })
      expect(store.candidateDetail(id)?.pickedPostId).toBeUndefined()
      expect(store.candidateDetail(id)?.recentDecision).toMatchObject({ kind: 'unassign', decidedBy: 'start-failed' })
      expect(countOf(database, 'publish_post')).toBe(0)
    }
    expect(enqueued).toEqual({ gate: 0, pick: 0 })
    expect(countOf(database, 'we_media_candidate_pick_pass')).toBe(0)
  })

  it('未接线端口：not-wired 且不改候选；store pickCandidateDirect 各状态映射', () => {
    const { database, store, state } = seeded()
    const id = pooled(database, store, state, 'direct-store-map')
    expect(store.pickCandidateDirect({ candidateId: 'missing' })).toEqual({ ok: false, reason: 'not-found' })
    expect(store.pickCandidateDirect({ candidateId: id })).toMatchObject({
      ok: true, candidate: { id, role: 'primary', pool: 'material' }
    })
    expect(store.candidateDetail(id)?.recentDecision).toMatchObject({
      kind: 'pick', outcome: 'picked', decidedByKind: 'user', decidedBy: 'user', reason: 'context-menu'
    })
    setCandidateToolPort(undefined)
    return expect(createCandidateDirectStart()(id)).resolves.toMatchObject({ ok: false, code: 'not-wired' })
  })

  it('§9.36.3 右键点名同样先求值：热点解读未到 → unusable，不碰候选、不建单、不调模型', async () => {
    const { database, store, state } = seeded()
    const id = pooled(database, store, state, 'direct-hot-pending', {
      sourceRef: 'square-hot-topic:slug-pending',
      text: '#热点（币安广场热榜第 1 名）\n\n#热点 · https://www.binance.com/zh-CN/square/hashtag/pending'
    })
    let runs = 0
    setPostGenerationRunner((request) => {
      runs += 1
      request?.onStart?.(WORK_KEY)
      return new Promise(() => {})
    })
    expect(await createCandidateDirectStart({ now: () => state.now })(id))
      .toEqual({ ok: false, code: 'unusable' })
    expect(runs).toBe(0)
    expect(store.candidateDetail(id)?.status).toBe('pooled')
    expect(countOf(database, 'publish_post')).toBe(0)
  })

  it('§2.39.2/PRD v62 右键点名不判 off-board：掉榜热点仍在池、可写、未过期、有正文 → 仍可起', async () => {
    const { database, store, state } = seeded()
    const id = pooled(database, store, state, 'direct-hot-off', {
      sourceRef: 'square-hot-topic:slug-off', sourceKind: 'analysis'
    })
    registerPostCandidateSourceReadPort({
      readWorthyTopics: async () => ({ state: 'empty', cause: 'no-worthy' }),
      readBloggerPosts: async () => ({ state: 'empty', cause: 'no-posts' }),
      readNewsMaterials: async () => ({ state: 'empty', cause: 'no-judged' }),
      readHotTopicBoard: async () => ({
        state: 'available', capturedAt: '2026-12-25T00:00:00.000Z', stale: false,
        items: [{ slug: 'slug-on', topicTag: '#on', topicUrl: 'https://x/on', rank: 1 }]
      })
    } as PostCandidateSourceReadPort)
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner((request) => {
      requests.push(request!)
      request?.onStart?.(WORK_KEY)
      return new Promise(() => {})
    })
    expect(await createCandidateDirectStart({ now: () => state.now })(id)).toEqual({ ok: true, code: 'started' })
    expect(requests).toHaveLength(1)
    expect(store.candidateDetail(id)).toMatchObject({
      status: 'picked', recentDecision: { kind: 'pick', reason: 'context-menu' }
    })
  })
})
