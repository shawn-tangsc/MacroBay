import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import type { PostGenerationRequest, PostGenerationRunner } from '@platform/ai/agent/capabilities/postGeneration'
import { setPostGenerationRunner } from '@platform/ai/agent/capabilities/postGeneration'
import { createPostCandidateTools, setPostCandidateToolPorts } from '@platform/desktop/main/mcp/tools/postCandidateTools'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { registerPostCandidateSourceReadPort, type PostCandidateSourceReadPort } from '../contracts/candidateSourcePort'
import { toBoardState } from '../contracts/publishBoard'
import { setCandidateToolPort, createCandidateToolPort, settleOrphanedCandidateOrders } from './candidateToolPorts'
import { handleListPostCandidates, handlePickPostCandidates } from './pickHandlers'
import { wireCandidateToolPorts } from './wireCandidateTools'

const NOW = 80_000_000_000
const HOUR = 3_600_000
const WORK_KEY = 'postgen:巳蛇 · 生成帖子 · 候选测试@2026-12-23T00:00:00.000Z'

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
    candidateId: id, sessionId: `sess-${key}`, outcome: 'accept', score: { audience: 3, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 }, canWrite: 'writable',
    validityKind: validity.validUntil === undefined ? 'none' : 'until_next_release',
    ...(validity.validUntil === undefined ? {} : { validUntil: validity.validUntil }),
    reason: '可写'
  })).toEqual({ ok: true, status: 'pooled' })
  return id
}

const flush = async (): Promise<void> => {
  for (let index = 0; index < 5; index += 1) await Promise.resolve()
}

afterEach(() => {
  setPostGenerationRunner(undefined)
  setPostCandidateToolPorts(null)
  setCandidateToolPort(undefined)
  registerPostCandidateSourceReadPort(undefined)
})

describe('S4 挑选 handler：list / pick → 起单全链路', () => {
  it('pick 成功：校验并消耗 pass、逐条 pooled→picked、调 runner 全 11 棒（不 await 整轮）、onStart 开 candidate 在编行并关联、seed 与 userRequest 进请求', async () => {
    const { database, store, state } = seeded()
    const primary = pooled(database, store, state, 'primary', { title: '主素材标题', userRequest: '用户原话：别写太猛', url: 'https://example.com/a' })
    const supplementary = pooled(database, store, state, 'supp')
    const view = pooled(database, store, state, 'view', { pool: 'view', userRequest: '用户原话：站在读者角度' })
    const pass = store.issuePickPass('gate-accept')

    const listed = await handleListPostCandidates({ pickPass: pass.pass })
    expect(listed).toMatchObject({ ok: true, counts: { material: 2, view: 1 } })

    const requests: PostGenerationRequest[] = []
    const runner: PostGenerationRunner = (request) => {
      requests.push(request!)
      request?.onStart?.(WORK_KEY)
      return new Promise(() => {}) // 受理即返回，不等整轮
    }
    setPostGenerationRunner(runner)
    const picked = await handlePickPostCandidates({
      pickPass: pass.pass, primaryMaterialId: primary, supplementaryMaterialIds: [supplementary],
      primaryViewId: view, readerMessage: '读者原话：写短一点'
    })
    expect(picked).toEqual({ ok: true, workKey: WORK_KEY, pickedCandidateIds: [primary, supplementary, view] })
    expect(requests).toHaveLength(1)
    const request = requests[0]!
    expect(request).toMatchObject({
      originPool: 'material',
      title: '主素材标题', body: '候选 primary', url: 'https://example.com/a',
      source: 'news', itemId: 'news-primary', readerMessage: '读者原话：写短一点'
    })
    expect(request.seedCandidates).toEqual([
      {
        candidateId: primary, pool: 'material', role: 'primary', title: '主素材标题',
        text: '候选 primary', url: 'https://example.com/a', userRequest: '用户原话：别写太猛'
      },
      { candidateId: supplementary, pool: 'material', role: 'supplementary', text: '候选 supp' },
      { candidateId: view, pool: 'view', role: 'view', text: '候选 view', userRequest: '用户原话：站在读者角度' }
    ])
    for (const id of [primary, supplementary, view]) {
      expect(store.candidateDetail(id)).toMatchObject({ status: 'picked', pickedPostId: WORK_KEY })
      const row = database.prepare('select status, picked_by, picked_post_id from we_media_candidate where id = ?').get(id) as Record<string, unknown>
      expect(row).toMatchObject({ status: 'picked', picked_by: 'zodiac-snake', picked_post_id: WORK_KEY })
    }
    const post = database.prepare('select origin_kind, origin_ref, state from publish_post where id = ?').get(WORK_KEY) as Record<string, unknown>
    expect(post).toMatchObject({ origin_kind: 'candidate', origin_ref: primary, state: 'writing' })
    expect((await handleListPostCandidates({ pickPass: pass.pass }))).toEqual({ ok: false, reason: 'pass-used' })
    expect(store.candidateBoard().pools.material.items.some((row) => row.id === primary)).toBe(false)
  })

  it('runner 未接线/同步抛错/未触发 onStart：返回 start-failed，候选补偿回 pooled，pass 复位可用', async () => {
    const { database, store, state } = seeded()
    const cases: Array<{ key: string; runner: PostGenerationRunner | undefined }> = [
      { key: 'no-runner', runner: undefined },
      { key: 'throws', runner: (() => { throw new Error('boom') }) as PostGenerationRunner },
      { key: 'early-fail', runner: async () => ({ ok: false, detail: 'rooms-down', seconds: 0 }) },
      { key: 'no-start', runner: async () => ({ ok: true, detail: 'finished', seconds: 0 }) }
    ]
    for (const entry of cases) {
      const id = pooled(database, store, state, entry.key)
      const pass = store.issuePickPass('gate-accept')
      setPostGenerationRunner(entry.runner)
      const result = await handlePickPostCandidates({ pickPass: pass.pass, primaryMaterialId: id }) as Record<string, unknown>
      expect(result).toMatchObject({ ok: false, reason: 'start-failed' })
      await flush()
      expect(store.candidateDetail(id)).toMatchObject({ status: 'pooled' })
      expect(store.candidateDetail(id)?.pickedPostId).toBeUndefined()
      expect(store.candidateDetail(id)?.recentDecision).toMatchObject({ kind: 'unassign', decidedBy: 'start-failed' })
      // pass 复位：同一 pass 立即又能列可挑候选。
      expect(store.pickableCandidates(pass.pass)).toMatchObject({ ok: true })
    }
  })

  it('成帖前结束：runner 结束未发布 → 回 pooled；发布 hook 已把候选标 used → release 不动；已过期 → expired', async () => {
    const { database, store, state } = seeded()
    const released = pooled(database, store, state, 'released')
    const pass = store.issuePickPass('gate-accept')
    let finish: ((value: Readonly<{ ok: boolean; detail: string; seconds: number }>) => void) | undefined
    const runner: PostGenerationRunner = (request) => {
      request?.onStart?.('postgen:released@2026-12-23T00:00:00.000Z')
      return new Promise((resolve) => { finish = resolve })
    }
    setPostGenerationRunner(runner)
    await handlePickPostCandidates({ pickPass: pass.pass, primaryMaterialId: released })
    expect(store.candidateDetail(released)?.status).toBe('picked')
    finish?.({ ok: true, detail: 'succeeded', seconds: 1 })
    await flush()
    expect(store.candidateDetail(released)).toMatchObject({ status: 'pooled' })
    expect(store.candidateDetail(released)?.recentDecision).toMatchObject({ kind: 'unassign', decidedBy: 'run-ended' })
    const releasedState = (database.prepare('select state from publish_post where id = ?').get('postgen:released@2026-12-23T00:00:00.000Z') as { state: 'discarded' }).state
    expect(releasedState).not.toBe('writing')
    expect(toBoardState(releasedState)).toBe('not-published')

    const used = pooled(database, store, state, 'used')
    const pass2 = store.issuePickPass('gate-accept')
    const runnerUsed: PostGenerationRunner = (request) => {
      const workKey = 'postgen:used@2026-12-23T00:00:00.000Z'
      request?.onStart?.(workKey)
      store.setPostState(workKey, 'published', state.now)
      store.markCandidatesUsedByPost(workKey)
      return Promise.resolve({ ok: true, detail: 'succeeded', seconds: 1 })
    }
    setPostGenerationRunner(runnerUsed)
    await handlePickPostCandidates({ pickPass: pass2.pass, primaryMaterialId: used })
    await flush()
    expect(store.candidateDetail(used)).toMatchObject({ status: 'used' })
    expect((database.prepare('select state from publish_post where id = ?').get('postgen:used@2026-12-23T00:00:00.000Z') as { state: string }).state).toBe('published')

    const expiring = pooled(database, store, state, 'expiring', {}, { validUntil: NOW + 2 * HOUR })
    const pass3 = store.issuePickPass('gate-accept')
    const runnerExpiring: PostGenerationRunner = (request) => {
      request?.onStart?.('postgen:expiring@2026-12-23T00:00:00.000Z')
      return Promise.resolve({ ok: false, detail: 'failed', seconds: 1 })
    }
    setPostGenerationRunner(runnerExpiring)
    await handlePickPostCandidates({ pickPass: pass3.pass, primaryMaterialId: expiring })
    await flush()
    expect(store.candidateDetail(expiring)?.status).toBe('pooled')
    // 再挑一次并让结束发生在过期之后 → expired。
    const pass4 = store.issuePickPass('gate-accept')
    let resolveLate: ((value: Readonly<{ ok: boolean; detail: string; seconds: number }>) => void) | undefined
    setPostGenerationRunner((request) => {
      request?.onStart?.('postgen:late@2026-12-23T00:00:00.000Z')
      return new Promise((resolve) => { resolveLate = resolve })
    })
    await handlePickPostCandidates({ pickPass: pass4.pass, primaryMaterialId: expiring })
    state.now += 3 * HOUR
    resolveLate?.({ ok: false, detail: 'failed', seconds: 1 })
    await flush()
    expect(store.candidateDetail(expiring)).toMatchObject({ status: 'expired' })
    expect(store.candidateDetail(expiring)?.recentDecision).toMatchObject({ kind: 'expire', decidedBy: 'run-ended-expired' })
    expect((database.prepare('select state from publish_post where id = ?').get('postgen:late@2026-12-23T00:00:00.000Z') as { state: string }).state).toBe('discarded')
  })

  it('形状校验：缺 pickPass/primaryMaterialId、补充素材重复或含主素材、view 当主素材都拒绝且不落状态', async () => {
    const { database, store, state } = seeded()
    const primary = pooled(database, store, state, 'primary')
    const view = pooled(database, store, state, 'view', { pool: 'view' })
    const pass = store.issuePickPass('gate-accept')
    await expect(handleListPostCandidates({})).resolves.toMatchObject({ ok: false, reason: 'invalid-shape' })
    await expect(handlePickPostCandidates({ pickPass: pass.pass })).resolves.toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'primary-required' })
    await expect(handlePickPostCandidates({
      pickPass: pass.pass, primaryMaterialId: primary, supplementaryMaterialIds: [primary]
    })).resolves.toMatchObject({ ok: false, reason: 'invalid-shape' })
    await expect(handlePickPostCandidates({
      pickPass: pass.pass, primaryMaterialId: primary, supplementaryMaterialIds: ['a', 'a']
    })).resolves.toMatchObject({ ok: false, reason: 'invalid-shape' })
    await expect(handlePickPostCandidates({
      pickPass: pass.pass, primaryMaterialId: primary, primaryViewId: view, supplementaryMaterialIds: [view]
    })).resolves.toMatchObject({ ok: false, reason: 'invalid-shape' })
    await expect(handlePickPostCandidates({ pickPass: pass.pass, primaryMaterialId: view })).resolves.toMatchObject({ ok: false, reason: 'candidate-not-eligible' })
    expect(store.candidateDetail(primary)?.status).toBe('pooled')
    expect(store.pickableCandidates(pass.pass)).toMatchObject({ ok: true })
  })

  it('观点单独作主内容起单（§9.9）：originPool=view、source=external、无 itemId、publishedAt=原帖时刻、originRef=观点候选 id', async () => {
    const { database, store, state } = seeded()
    const view = pooled(database, store, state, 'view-main', {
      pool: 'view', title: '@Cobie 的博主帖（观点）', text: '博主观点正文',
      url: 'https://x.com/Cobie/status/p1', sourceKind: 'external', sourceRef: 'x-post:p1',
      sourcePublishedAt: NOW - 1_000
    })
    const pass = store.issuePickPass('gate-accept')
    const requests: PostGenerationRequest[] = []
    let finish: ((value: Readonly<{ ok: boolean; detail: string; seconds: number }>) => void) | undefined
    setPostGenerationRunner((request) => {
      requests.push(request!)
      request?.onStart?.(WORK_KEY)
      return new Promise((resolve) => { finish = resolve })
    })
    const picked = await handlePickPostCandidates({ pickPass: pass.pass, primaryViewId: view })
    expect(picked).toEqual({ ok: true, workKey: WORK_KEY, pickedCandidateIds: [view] })
    const request = requests[0]!
    expect(request).toMatchObject({
      originPool: 'view', title: '@Cobie 的博主帖（观点）', body: '博主观点正文',
      url: 'https://x.com/Cobie/status/p1', source: 'external',
      publishedAt: new Date(NOW - 1_000).toISOString()
    })
    expect(request.itemId).toBeUndefined()
    expect(request.seedCandidates).toEqual([{
      candidateId: view, pool: 'view', role: 'primary', title: '@Cobie 的博主帖（观点）',
      text: '博主观点正文', url: 'https://x.com/Cobie/status/p1'
    }])
    expect(store.candidateDetail(view)).toMatchObject({ status: 'picked', pickedPostId: WORK_KEY })
    const post = database.prepare('select origin_kind, origin_ref, state from publish_post where id = ?').get(WORK_KEY) as Record<string, unknown>
    expect(post).toMatchObject({ origin_kind: 'candidate', origin_ref: view, state: 'writing' })

    finish?.({ ok: true, detail: 'succeeded', seconds: 1 })
    await flush()
    expect(store.candidateDetail(view)).toMatchObject({ status: 'pooled' })
    expect(store.candidateDetail(view)?.pickedPostId).toBeUndefined()
    expect((database.prepare('select state from publish_post where id = ?').get(WORK_KEY) as { state: string }).state).toBe('discarded')

    // 成帖 → view 候选也标 used。
    const usedView = pooled(database, store, state, 'view-used', {
      pool: 'view', title: '@Cobie 的博主帖（观点）', text: '观点正文 2',
      url: 'https://x.com/Cobie/status/p2', sourceKind: 'external', sourceRef: 'x-post:p2'
    })
    const pass2 = store.issuePickPass('gate-accept')
    const usedKey = 'postgen:view-used@2026-12-23T00:00:00.000Z'
    setPostGenerationRunner((req) => {
      req?.onStart?.(usedKey)
      store.setPostState(usedKey, 'published', state.now)
      store.markCandidatesUsedByPost(usedKey)
      return Promise.resolve({ ok: true, detail: 'succeeded', seconds: 1 })
    })
    await handlePickPostCandidates({ pickPass: pass2.pass, primaryViewId: usedView })
    await flush()
    expect(store.candidateDetail(usedView)).toMatchObject({ status: 'used', pickedPostId: usedKey })

    // 起单失败（runner 未接线）→ view 回 pooled、pass 复位。
    const failedView = pooled(database, store, state, 'view-fail', {
      pool: 'view', title: '@Cobie 的博主帖（观点）', text: '观点正文 3',
      url: 'https://x.com/Cobie/status/p3', sourceKind: 'external', sourceRef: 'x-post:p3'
    })
    const pass3 = store.issuePickPass('gate-accept')
    setPostGenerationRunner(undefined)
    const failed = await handlePickPostCandidates({ pickPass: pass3.pass, primaryViewId: failedView })
    expect(failed).toMatchObject({ ok: false, reason: 'start-failed' })
    await flush()
    expect(store.candidateDetail(failedView)).toMatchObject({ status: 'pooled' })
    expect(store.candidateDetail(failedView)?.recentDecision).toMatchObject({ kind: 'unassign', decidedBy: 'start-failed' })
    expect(store.pickableCandidates(pass3.pass)).toMatchObject({ ok: true })
  })

  it('平台工具外壳已接线：list_post_candidates / pick_post_candidates 经端口真实可调（非未接线）', async () => {
    const { database, store, state } = seeded()
    const id = pooled(database, store, state, 'tool-list')
    const pass = store.issuePickPass('gate-accept')
    setPostGenerationRunner((request) => {
      request?.onStart?.(WORK_KEY)
      return new Promise(() => {})
    })
    wireCandidateToolPorts()
    const tools = createPostCandidateTools({})
    const listTool = tools.find((tool) => tool.name === 'list_post_candidates')!
    const pickTool = tools.find((tool) => tool.name === 'pick_post_candidates')!
    const listed = await listTool.call({ pickPass: pass.pass })
    expect(listed.isError).not.toBe(true)
    expect(listed.structuredContent).toMatchObject({ ok: true, counts: { material: 1, view: 0 } })
    const picked = await pickTool.call({ pickPass: pass.pass, primaryMaterialId: id })
    expect(picked.isError).not.toBe(true)
    expect(picked.structuredContent).toMatchObject({ ok: true, workKey: WORK_KEY, pickedCandidateIds: [id] })
  })

  it('重启孤儿收口：在编行移出 drafting（discarded → not-published），picked 候选按当前有效期回 pooled/expired', async () => {
    const { database, store, state } = seeded()
    const future = pooled(database, store, state, 'orphan-future')
    const expiring = pooled(database, store, state, 'orphan-exp', {}, { validUntil: NOW + HOUR })
    const workKeyFuture = 'postgen:orphan-future@2026-12-23T00:00:00.000Z'
    const workKeyExpiring = 'postgen:orphan-exp@2026-12-23T00:00:00.000Z'

    const pass1 = store.issuePickPass('gate-accept')
    setPostGenerationRunner((request) => {
      request?.onStart?.(workKeyFuture)
      return new Promise(() => {})
    })
    await handlePickPostCandidates({ pickPass: pass1.pass, primaryMaterialId: future })
    const pass2 = store.issuePickPass('gate-accept')
    setPostGenerationRunner((request) => {
      request?.onStart?.(workKeyExpiring)
      return new Promise(() => {})
    })
    await handlePickPostCandidates({ pickPass: pass2.pass, primaryMaterialId: expiring })
    expect(store.candidateDetail(future)?.status).toBe('picked')
    expect(store.candidateDetail(expiring)?.status).toBe('picked')

    state.now += 2 * HOUR
    settleOrphanedCandidateOrders([workKeyFuture, workKeyExpiring])
    const stateOf = (workKey: string): string => (database.prepare('select state from publish_post where id = ?').get(workKey) as { state: string }).state
    expect(stateOf(workKeyFuture)).toBe('discarded')
    expect(stateOf(workKeyExpiring)).toBe('discarded')
    // 不进 drafting 列表（映射到 not-published）。
    const boardStates = store.listBoardPosts().rows.map((row) => row.postId)
    expect(boardStates).not.toContain(workKeyFuture)
    expect(boardStates).not.toContain(workKeyExpiring)
    expect(store.candidateDetail(future)?.status).toBe('pooled')
    expect(store.candidateDetail(expiring)).toMatchObject({ status: 'expired' })
    expect(store.candidateDetail(expiring)?.recentDecision).toMatchObject({ kind: 'expire', decidedBy: 'run-ended-expired' })
  })

  it('§9.11 热点快照：热点主/补充候选取 available 非 stale 当前榜快照进 seedCandidates；非热点不附', async () => {
    const { database, store, state } = seeded()
    const hotPrimary = pooled(database, store, state, 'hot-main', {
      title: '热点 A', text: '热点解读 A', url: 'https://example.com/topic-a',
      sourceKind: 'analysis', sourceRef: 'square-hot-topic:slug-a'
    })
    const hotSupp = pooled(database, store, state, 'hot-supp', {
      title: '热点 B', text: '热点解读 B', url: 'https://example.com/topic-b',
      sourceKind: 'analysis', sourceRef: 'square-hot-topic:slug-b'
    })
    const pass = store.issuePickPass('gate-accept')
    let boardCalls = 0
    registerPostCandidateSourceReadPort({
      readWorthyTopics: async () => ({ state: 'empty', cause: 'no-worthy' }),
      readBloggerPosts: async () => ({ state: 'empty', cause: 'no-posts' }),
      readNewsMaterials: async () => ({ state: 'empty', cause: 'no-judged' }),
      readHotTopicBoard: async () => {
        boardCalls += 1
        return {
          state: 'available', capturedAt: '2026-12-24T10:00:00.000Z', stale: false,
          items: [
            { slug: 'slug-a', topicTag: '热点 A', topicUrl: 'https://example.com/topic-a', rank: 2, discussingCount: 120, rankDelta: 3, discussingDelta: 40, rising: true },
            { slug: 'slug-b', topicTag: '热点 B', topicUrl: 'https://example.com/topic-b', rank: 9, discussingCount: 30, rankDelta: -2, discussingDelta: -5, rising: false }
          ]
        }
      }
    })
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner((request) => {
      requests.push(request!)
      request?.onStart?.(WORK_KEY)
      return new Promise(() => {})
    })
    const picked = await handlePickPostCandidates({
      pickPass: pass.pass, primaryMaterialId: hotPrimary, supplementaryMaterialIds: [hotSupp]
    })
    expect(picked).toMatchObject({ ok: true })
    expect(boardCalls).toBe(1)
    const seeds = requests[0]!.seedCandidates!
    expect(seeds[0]!.hotTopicSnapshot).toEqual({
      slug: 'slug-a', rank: 2, discussingCount: 120, rankDelta: 3, discussingDelta: 40,
      rising: true, capturedAt: '2026-12-24T10:00:00.000Z'
    })
    expect(seeds[1]!.hotTopicSnapshot).toMatchObject({ slug: 'slug-b', rank: 9, rising: false })
  })

  it('§9.11 快照不可核（stale/unavailable）不附快照、不编数字；未选热点候选不调用读口', async () => {
    const { database, store, state } = seeded()
    const nonHot = pooled(database, store, state, 'plain')
    let calls = 0
    registerPostCandidateSourceReadPort({
      readWorthyTopics: async () => ({ state: 'empty', cause: 'no-worthy' }),
      readBloggerPosts: async () => ({ state: 'empty', cause: 'no-posts' }),
      readNewsMaterials: async () => ({ state: 'empty', cause: 'no-judged' }),
      readHotTopicBoard: async () => { calls += 1; throw new Error('should-not-be-called') }
    })
    const pass = store.issuePickPass('gate-accept')
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner((request) => {
      requests.push(request!)
      request?.onStart?.(WORK_KEY)
      return new Promise(() => {})
    })
    await handlePickPostCandidates({ pickPass: pass.pass, primaryMaterialId: nonHot })
    expect(calls).toBe(0)
    expect('hotTopicSnapshot' in requests[0]!.seedCandidates![0]!).toBe(false)

    for (const board of [
      { state: 'available' as const, capturedAt: '2026-12-24T09:00:00.000Z', stale: true, items: [{ slug: 'slug-c', topicTag: '热点 C', topicUrl: 'https://example.com/c', rank: 1, discussingCount: 99, rising: true }] },
      { state: 'unavailable' as const, reason: 'hot-db-down' }
    ]) {
      registerPostCandidateSourceReadPort({
        readWorthyTopics: async () => ({ state: 'empty', cause: 'no-worthy' }),
        readBloggerPosts: async () => ({ state: 'empty', cause: 'no-posts' }),
        readNewsMaterials: async () => ({ state: 'empty', cause: 'no-judged' }),
        readHotTopicBoard: async () => board
      })
      const hot = pooled(database, store, state, `hot-${board.state}`, {
        title: `热点 C ${board.state}`, text: '解读', sourceKind: 'analysis', sourceRef: 'square-hot-topic:slug-c',
        url: `https://example.com/c-${board.state}`
      })
      const passNext = store.issuePickPass('gate-accept')
      const reqs: PostGenerationRequest[] = []
      setPostGenerationRunner((request) => {
        reqs.push(request!)
        request?.onStart?.(WORK_KEY)
        return new Promise(() => {})
      })
      await handlePickPostCandidates({ pickPass: passNext.pass, primaryMaterialId: hot })
      expect('hotTopicSnapshot' in reqs[0]!.seedCandidates![0]!).toBe(false)
    }
  })
})
