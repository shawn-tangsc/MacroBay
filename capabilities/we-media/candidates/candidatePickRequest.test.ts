import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { PostGenerationRequest, PostGenerationRunner } from '@platform/ai/agent/capabilities/postGeneration'
import { setPostGenerationRunner } from '@platform/ai/agent/capabilities/postGeneration'
import { createPublishBoardStore } from '../store/publishBoardStore'
import {
  registerPostCandidateSourceReadPort,
  type PostCandidateSourceReadPort
} from '../contracts/candidateSourcePort'
import { setCandidateJobPort } from './candidateJobPorts'
import { createCandidatePickRequest } from './candidatePickRequest'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'

const NOW = Date.now()
const SCORE = { audience: 4, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 } as const
type ScoreDims = { audience: number; hook: number; wallet: number; timing: number; source: number; writable: number }

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(database, () => state.now)
  setCandidateToolPort(createCandidateToolPort(store))
  return { database, store, state }
}

function pooled(
  database: DatabaseSync,
  store: ReturnType<typeof createPublishBoardStore>,
  state: { now: number },
  key: string,
  options: Readonly<{
    score?: ScoreDims | null
    pool?: 'material' | 'view'
    sourceRef?: string
    validUntil?: number
    canWrite?: 'writable' | 'unwritable'
    text?: string
  }> = {}
): string {
  state.now += 1_000
  const submitted = store.submitCandidate({
    pool: options.pool ?? 'material', contentKind: 'text', text: options.text ?? `候选 ${key}`,
    providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
    sourceKind: 'analysis', sourceRef: options.sourceRef ?? `topic:${key}`, sourceLabel: key,
    idempotencyKey: `key-${key}`
  })
  if (!submitted.ok) throw new Error(submitted.detail)
  const id = submitted.candidate.id
  const claimed = store.claimNextPendingGate(`sess-${key}`)
  expect(claimed?.candidate.id).toBe(id)
  expect(store.decideCandidate({
    candidateId: id, sessionId: `sess-${key}`, outcome: 'accept', canWrite: 'writable', validityKind: 'none',
    score: options.score ?? SCORE
  })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
  if (options.score === null) {
    database.prepare(
      `update we_media_candidate
          set score_total = null, score_audience = null, score_hook = null, score_wallet = null,
              score_timing = null, score_source = null, score_writable = null, scored_at = null,
              score_content_hash = null, score_version = null, score_origin = null
        where id = ?`
    ).run(id)
  }
  if (options.validUntil !== undefined) {
    database.prepare('update we_media_candidate set valid_until = ? where id = ?').run(options.validUntil, id)
  }
  if (options.canWrite === 'unwritable') {
    database.prepare("update we_media_candidate set can_write = 'unwritable' where id = ?").run(id)
  }
  return id
}

function runnerCapturing(requests: PostGenerationRequest[], workKey = 'postgen:auto@2026-12-25T00:00:00.000Z'): PostGenerationRunner {
  return (request) => {
    requests.push(request!)
    request?.onStart?.(workKey)
    return new Promise(() => {})
  }
}

afterEach(() => {
  setCandidateToolPort(undefined)
  setPostGenerationRunner(undefined)
  setCandidateJobPort(undefined)
  registerPostCandidateSourceReadPort(undefined)
})

describe('§9.13.3 按钮按分确定性自动挑选', () => {
  it('基础候选存在但都没有 fresh 分 → scoring（先于热点读取）；基础候选为空 → empty', async () => {
    const { database, store, state } = seeded()
    pooled(database, store, state, 'unscored-a', { score: null, sourceRef: 'square-hot-topic:slug-x' })
    pooled(database, store, state, 'unscored-b', { score: null })
    setPostGenerationRunner(runnerCapturing([]))
    expect(await createCandidatePickRequest()()).toEqual({ ok: false, code: 'scoring' })
  })

  it('§9.16 empty/scoring 先于热点读取：没有 fresh 分时不读热点榜', async () => {
    const { database, store, state } = seeded()
    pooled(database, store, state, 'unscored-hot', { score: null, sourceRef: 'square-hot-topic:slug-x' })
    let reads = 0
    registerPostCandidateSourceReadPort({
      readWorthyTopics: async () => ({ state: 'empty', cause: 'no-worthy' }),
      readBloggerPosts: async () => ({ state: 'empty', cause: 'no-posts' }),
      readNewsMaterials: async () => ({ state: 'empty', cause: 'no-judged' }),
      readHotTopicBoard: async () => { reads += 1; return { state: 'empty', cause: 'not-captured' } }
    } as PostCandidateSourceReadPort)
    setPostGenerationRunner(runnerCapturing([]))
    expect(await createCandidatePickRequest()()).toEqual({ ok: false, code: 'scoring' })
    expect(reads).toBe(0)
  })

  it('两池合并按总分→hook→audience→timing→source→wallet→writable→enteredAt 取第一条；未评分不参与', async () => {
    const { database, store, state } = seeded()
    const unrated = pooled(database, store, state, 'unrated', { score: null })
    const low = pooled(database, store, state, 'low', { score: { audience: 3, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 } })
    const high = pooled(database, store, state, 'high', { pool: 'view', score: { audience: 5, hook: 3, wallet: 3, timing: 3, source: 3, writable: 3 } })
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(requests))
    const result = await createCandidatePickRequest()()
    expect(result).toEqual({ ok: true, code: 'handed' })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ originPool: 'view', body: '候选 high' })
    expect(store.candidateDetail(high)).toMatchObject({ status: 'picked', recentDecision: { kind: 'pick', reason: 'user-button-score', decidedBy: 'user' } })
    expect(store.candidateDetail(low)?.status).toBe('pooled')
    expect(store.candidateDetail(unrated)?.status).toBe('pooled')
    expect(Number((database.prepare('select count(*) as n from we_media_candidate_pick_pass').get() as { n: number }).n)).toBe(0)
  })

  it('同分按 hook→audience→timing→source→wallet→writable→enteredAt 收口', async () => {
    const { database, store, state } = seeded()
    const older = pooled(database, store, state, 'older', { score: { audience: 4, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 } })
    const first = pooled(database, store, state, 'first', { score: { audience: 4, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 } })
    const betterHook = pooled(database, store, state, 'better-hook', { score: { audience: 4, hook: 3, wallet: 2, timing: 2, source: 2, writable: 2 } })
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(requests))
    expect(await createCandidatePickRequest()()).toEqual({ ok: true, code: 'handed' })
    expect(requests[0]).toMatchObject({ body: '候选 better-hook' })
    expect(older).toBeDefined(); expect(first).toBeDefined()
  })

  it('§9.16 按钮按当前分选材：热点掉榜后当前时效归 0，不再压过在榜/非热点', async () => {
    const { database, store, state } = seeded()
    const hotOff = pooled(database, store, state, 'hot-off', {
      sourceRef: 'square-hot-topic:slug-off',
      score: { audience: 5, hook: 3, wallet: 3, timing: 3, source: 3, writable: 3 }
    })
    const normal = pooled(database, store, state, 'normal', {
      sourceRef: 'topic:normal',
      score: { audience: 5, hook: 3, wallet: 3, timing: 3, source: 3, writable: 3 }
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
    setPostGenerationRunner(runnerCapturing(requests))
    expect(await createCandidatePickRequest()()).toEqual({ ok: true, code: 'handed' })
    expect(requests[0]).toMatchObject({ body: '候选 normal' })
    // 热点掉榜当前时效 0：85 分（不再按初评 100 分）；非热点保持 100 分。
    expect(store.candidateDetail(hotOff, { hotBoard: { state: 'available', capturedAt: 'x', stale: false, items: [{ slug: 'slug-on', topicTag: '#on', topicUrl: 'https://x/on', rank: 1 }] } })?.score)
      .toMatchObject({ total: 75, timing: 0, timingState: 'off-board' })
    expect(store.candidateDetail(normal)?.score).toMatchObject({ total: 100, timing: 3, timingState: 'static' })
  })

  it('过期/不可用/被抢的跳过下一条；耗尽 empty；起单失败回滚当前候选返 failed 不换下一条', async () => {
    const { database, store, state } = seeded()
    const expired = pooled(database, store, state, 'expired-cand', { score: { audience: 5, hook: 3, wallet: 3, timing: 3, source: 3, writable: 3 } })
    database.prepare("update we_media_candidate set valid_until = ? where id = ?").run(NOW - 1, expired)
    const gone = pooled(database, store, state, 'gone-cand', { score: { audience: 4, hook: 3, wallet: 3, timing: 3, source: 3, writable: 3 } })
    database.prepare("update we_media_candidate set status = 'used' where id = ?").run(gone)
    const good = pooled(database, store, state, 'good-cand', { score: { audience: 4, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 } })
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(requests))
    expect(await createCandidatePickRequest()()).toEqual({ ok: true, code: 'handed' })
    expect(requests[0]).toMatchObject({ body: '候选 good-cand' })
    expect(database.prepare('select 1 from we_media_candidate where id = ?').get(good)).toBeDefined()

    // 只剩不可用/过期 → empty
    const { database: db2, store: store2, state: state2 } = seeded()
    const only = pooled(db2, store2, state2, 'only-expired', {})
    db2.prepare("update we_media_candidate set valid_until = ? where id = ?").run(NOW - 1, only)
    setPostGenerationRunner(runnerCapturing([]))
    expect(await createCandidatePickRequest()()).toEqual({ ok: false, code: 'empty' })

    // 起单失败：回滚当前候选并 failed，不换下一条
    const { database: db3, store: store3, state: state3 } = seeded()
    const failing = pooled(db3, store3, state3, 'failing', {})
    const next = pooled(db3, store3, state3, 'next', {})
    setPostGenerationRunner(() => { throw new Error('boom') })
    expect(await createCandidatePickRequest()()).toMatchObject({ ok: false, code: 'failed' })
    expect(store3.candidateDetail(failing)?.status).toBe('pooled')
    expect(store3.candidateDetail(next)?.status).toBe('pooled')
  })

  it('热点确定性资格：掉榜/不在榜跳过；不可核/过期跳过热点，仅剩热点→unreadable，有非热点照常选', async () => {
    const { database, store, state } = seeded()
    const hot = pooled(database, store, state, 'hot', { sourceRef: 'square-hot-topic:slug-a', score: { audience: 5, hook: 3, wallet: 3, timing: 3, source: 3, writable: 3 } })
    const cold = pooled(database, store, state, 'cold', { sourceRef: 'square-hot-topic:slug-cold', score: { audience: 4, hook: 3, wallet: 3, timing: 3, source: 3, writable: 3 } })
    const normal = pooled(database, store, state, 'normal', { sourceRef: 'topic:normal', score: SCORE })
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(requests))
    registerPostCandidateSourceReadPort({
      readWorthyTopics: async () => ({ state: 'empty', cause: 'no-worthy' }),
      readBloggerPosts: async () => ({ state: 'empty', cause: 'no-posts' }),
      readNewsMaterials: async () => ({ state: 'empty', cause: 'no-judged' }),
      readHotTopicBoard: async () => ({
        state: 'available', capturedAt: '2026-12-25T00:00:00.000Z', stale: false,
        items: [{ slug: 'slug-a', topicTag: '#a', topicUrl: 'https://x/a', rank: 1 }]
      })
    } as PostCandidateSourceReadPort)
    expect(await createCandidatePickRequest()()).toEqual({ ok: true, code: 'handed' })
    expect(requests[0]).toMatchObject({ body: '候选 hot' })
    expect(store.candidateDetail(requests[0]!.seedCandidates![0]!.candidateId)?.status).toBe('picked')
    expect(store.candidateDetail(cold)?.status).toBe('pooled')
    expect(store.candidateDetail(normal)?.status).toBe('pooled')
    expect(database.prepare('select 1 from we_media_candidate where id = ?').get(hot)).toBeDefined()

    // 榜不可核且只剩热点 → unreadable；有非热点照常选非热点
    const { database: db2, store: store2, state: state2 } = seeded()
    pooled(db2, store2, state2, 'hot-only', { sourceRef: 'square-hot-topic:slug-b', score: SCORE })
    setPostGenerationRunner(runnerCapturing([]))
    registerPostCandidateSourceReadPort(undefined)
    expect(await createCandidatePickRequest()()).toEqual({ ok: false, code: 'unreadable' })
    const { database: db3, store: store3, state: state3 } = seeded()
    pooled(db3, store3, state3, 'hot-only-2', { sourceRef: 'square-hot-topic:slug-b', score: SCORE })
    const plain = pooled(db3, store3, state3, 'plain', { sourceRef: 'topic:plain', score: SCORE })
    const reqs: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(reqs))
    expect(await createCandidatePickRequest()()).toEqual({ ok: true, code: 'handed' })
    expect(reqs[0]).toMatchObject({ body: '候选 plain' })
    expect(store3.candidateDetail(plain)?.status).toBe('picked')
  })

  it('单飞：并发第二次 busy；不调 enqueuePick/issuePickPass/wake/failed 不可写；runner/端口未接 not-wired', async () => {
    const { database, store, state } = seeded()
    pooled(database, store, state, 'one', {})
    let releaseStart: (() => void) | undefined
    const runner: PostGenerationRunner = (request) => {
      void releaseStart
      request?.onStart?.('postgen:slow@2026-12-25T00:00:00.000Z')
      return new Promise((resolve) => { releaseStart = () => resolve({ ok: true, detail: 'done', seconds: 0 }) })
    }
    setPostGenerationRunner(runner)
    const first = createCandidatePickRequest()()
    const second = createCandidatePickRequest()()
    expect(await second).toEqual({ ok: false, code: 'busy' })
    expect(await first).toEqual({ ok: true, code: 'handed' })
    setPostGenerationRunner(undefined)
    expect(await createCandidatePickRequest()()).toMatchObject({ ok: false, code: 'not-wired' })
    setCandidateToolPort(undefined)
    expect(await createCandidatePickRequest()()).toMatchObject({ ok: false, code: 'not-wired' })
  })
})

describe('§9.36.3 按需起写手：按钮起单前 writeTriggerOf', () => {
  const hotBoard = {
    readWorthyTopics: async () => ({ state: 'empty' as const, cause: 'no-worthy' as const }),
    readBloggerPosts: async () => ({ state: 'empty' as const, cause: 'no-posts' as const }),
    readNewsMaterials: async () => ({ state: 'empty' as const, cause: 'no-judged' as const }),
    readHotTopicBoard: async () => ({
      state: 'available' as const, capturedAt: '2026-12-25T00:00:00.000Z', stale: false,
      items: [{ slug: 'slug-on', topicTag: '#on', topicUrl: 'https://x/on', rank: 1 }]
    })
  }
  const high = { audience: 5, hook: 3, wallet: 3, timing: 3, source: 3, writable: 3 } as const

  it('热点解读未到 defer：不建单不调模型，按钮跳到下一条可写候选', async () => {
    const { database, store, state } = seeded()
    const hot = pooled(database, store, state, 'hot-pending', {
      sourceRef: 'square-hot-topic:slug-on', score: high,
      text: '#热点（币安广场热榜第 1 名）\n\n#热点 · https://www.binance.com/zh-CN/square/hashtag/on'
    })
    const normal = pooled(database, store, state, 'normal-ready', { sourceRef: 'topic:normal', score: high })
    registerPostCandidateSourceReadPort(hotBoard as PostCandidateSourceReadPort)
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(requests))
    expect(await createCandidatePickRequest()()).toEqual({ ok: true, code: 'handed' })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ body: '候选 normal-ready' })
    expect(store.candidateDetail(hot)?.status).toBe('pooled')
    expect(store.candidateDetail(normal)?.status).toBe('picked')
  })

  it('只有解读未到的热点候选：defer 后回既有空态，零起单零模型调用、不新建发帖行', async () => {
    const { database, store, state } = seeded()
    const hot = pooled(database, store, state, 'only-hot-pending', {
      sourceRef: 'square-hot-topic:slug-on', score: high,
      text: '#热点（币安广场热榜第 1 名）\n\n#热点 · https://www.binance.com/zh-CN/square/hashtag/on'
    })
    registerPostCandidateSourceReadPort(hotBoard as PostCandidateSourceReadPort)
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(requests))
    expect(await createCandidatePickRequest()()).toEqual({ ok: false, code: 'empty' })
    expect(requests).toHaveLength(0)
    expect(store.candidateDetail(hot)?.status).toBe('pooled')
    expect(Number((database.prepare('select count(*) as n from publish_post').get() as { n: number }).n)).toBe(0)
  })

  it('§2.39.2/PRD v62 按钮自动选材判 off-board：掉榜热点即使分更高也跳过改选下一条；只剩掉榜回 empty', async () => {
    const { database, store, state } = seeded()
    const hotOff = pooled(database, store, state, 'hot-off-higher', {
      sourceRef: 'square-hot-topic:slug-off', score: high
    })
    const normal = pooled(database, store, state, 'normal-lower', {
      sourceRef: 'topic:normal', score: SCORE
    })
    registerPostCandidateSourceReadPort(hotBoard as PostCandidateSourceReadPort)
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(requests))
    expect(await createCandidatePickRequest()()).toEqual({ ok: true, code: 'handed' })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ body: '候选 normal-lower' })
    expect(store.candidateDetail(hotOff)?.status).toBe('pooled')
    expect(store.candidateDetail(normal)?.status).toBe('picked')

    const { database: db2, store: store2, state: state2 } = seeded()
    const onlyOff = pooled(db2, store2, state2, 'only-hot-off', {
      sourceRef: 'square-hot-topic:slug-off', score: high
    })
    const reqs2: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(reqs2))
    expect(await createCandidatePickRequest()()).toEqual({ ok: false, code: 'empty' })
    expect(reqs2).toHaveLength(0)
    expect(store2.candidateDetail(onlyOff)?.status).toBe('pooled')
  })
})
