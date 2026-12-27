import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { PostGenerationRequest, PostGenerationRunner } from '@platform/ai/agent/capabilities/postGeneration'
import { setPostGenerationRunner } from '@platform/ai/agent/capabilities/postGeneration'
import { setPostCandidatePickRequest } from '@platform/ai/agent/capabilities/postGeneration'
import {
  registerPostCandidateSourceReadPort,
  type PostCandidateSourceReadPort
} from '../contracts/candidateSourcePort'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { createCandidatePickRequest } from './candidatePickRequest'
import { runChannelOrder } from './channelOrder'
import { forgetOrderStartLockForTest } from './orderStartLock'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'
import { setPostgenTrialControlReader } from '../workflow/postGenerationTrial'

const NOW = Date.now()
const SCORE = { money: 2, figure: 2, drama: 2, timing: 3, evidence: 2, audience: 2 } as const

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(database, () => state.now)
  setCandidateToolPort(createCandidateToolPort(store))
  return { database, store, state }
}

function pooledCandidate(
  database: DatabaseSync,
  store: ReturnType<typeof createPublishBoardStore>,
  state: { now: number },
  key: string,
  extra: Record<string, unknown> = {}
): string {
  state.now += 1_000
  const submitted = store.submitCandidate({
    pool: 'material', contentKind: 'text', text: `候选 ${key}`,
    providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
    sourceKind: 'news', sourceRef: `item-${key}`, sourceLabel: key, idempotencyKey: `key-${key}`,
    ...extra
  })
  if (!submitted.ok) throw new Error(submitted.detail)
  const id = submitted.candidate.id
  store.claimNextPendingGate(`sess-${key}`)
  expect(store.decideCandidate({
    candidateId: id, sessionId: `sess-${key}`, outcome: 'accept', canWrite: 'writable', validityKind: 'none',
    reason: '可写', score: SCORE
  })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
  return id
}

function runnerCapturing(requests: PostGenerationRequest[], workKey = 'postgen:channel@2026-12-25T00:00:00.000Z'): PostGenerationRunner {
  return (request) => {
    requests.push(request!)
    request?.onStart?.(workKey)
    return new Promise(() => {})
  }
}

function countOf(database: DatabaseSync, table: string): number {
  return Number((database.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n)
}

afterEach(() => {
  setCandidateToolPort(undefined)
  setPostGenerationRunner(undefined)
  setPostCandidatePickRequest(undefined)
  registerPostCandidateSourceReadPort(undefined)
  setPostgenTrialControlReader(undefined)
  forgetOrderStartLockForTest()
})

describe('§9.60.4 A/B 试跑入口（trialControlWorkKey）', () => {
  const CONTROL_KEY = 'postgen:对照@2026-12-27T02:25:35.092Z'
  const CONTROL_PAYLOAD = {
    schema: 4,
    news: {
      itemId: 'item-ctrl', title: '对照素材标题', body: '对照素材正文原文',
      publishedAt: '2026-12-27T01:00:00.000Z', url: 'https://example.com/ctrl', source: 'news', note: '卡名当标题'
    },
    reader: { message: '读者原话：讲清楚要不要动' },
    seedCandidates: [{
      candidateId: 'cand-ctrl', pool: 'material', role: 'primary', title: '对照素材标题',
      text: '对照素材正文原文', gateConclusion: { canWrite: 'writable', validityKind: 'none', reason: '可写', decidedAt: 1 }
    }],
    sourcePack: {
      version: 1,
      items: [{ ref: 'news:ctrl', kind: 'article', status: 'ok', content: '对照 sourcePack 原文全文' }]
    }
  }

  it('只读对照记录重建请求：同 material/seed/reader/originPool/sourcePack，设 flowVersion=three-step 与 trial；绕过候选 CAS、不改候选、不写发帖库', async () => {
    const { database, store, state } = seeded()
    const id = pooledCandidate(database, store, state, 'ctrl-hit')
    setPostgenTrialControlReader((workKey) => {
      if (workKey !== CONTROL_KEY) throw new Error('unexpected key')
      return { items: [{ payload: CONTROL_PAYLOAD }] }
    })
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(requests, CONTROL_KEY))
    const result = await runChannelOrder({
      submittedBy: 'test-bot',
      materialTitle: '调用方传的标题（试跑应忽略）', materialBody: '调用方传的正文（试跑应忽略）',
      trialControlWorkKey: `  ${CONTROL_KEY}  `
    })
    expect(result).toEqual({ ok: true, code: 'started' })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({
      title: '对照素材标题', body: '对照素材正文原文', url: 'https://example.com/ctrl',
      itemId: 'item-ctrl', publishedAt: '2026-12-27T01:00:00.000Z', source: 'news',
      materialNote: '卡名当标题', readerMessage: '读者原话：讲清楚要不要动', originPool: 'material',
      flowVersion: 'three-step', trial: { controlWorkKey: CONTROL_KEY }
    })
    expect(requests[0]!.seedCandidates).toEqual(CONTROL_PAYLOAD.seedCandidates)
    expect((requests[0] as unknown as Record<string, unknown>).trialSourcePack).toMatchObject({
      version: 1, items: [{ ref: 'news:ctrl', content: '对照 sourcePack 原文全文' }]
    })
    // 候选池 CAS 与候选状态不动；也不落发帖库在编行。
    expect(store.candidateDetail(id)).toMatchObject({ status: 'pooled' })
    expect(store.candidateDetail(id)?.recentDecision).not.toMatchObject({ kind: 'pick' })
    expect(countOf(database, 'publish_post')).toBe(0)
  })

  it('对照记录读不到 / 读取未接线 → failed（不建单、不改候选）', async () => {
    const { database, store, state } = seeded()
    const id = pooledCandidate(database, store, state, 'ctrl-hit-2')
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(requests))
    const unwired = await runChannelOrder({ submittedBy: 'test-bot', trialControlWorkKey: CONTROL_KEY })
    expect(unwired).toMatchObject({ ok: false, code: 'failed' })
    expect(requests).toHaveLength(0)
    setPostgenTrialControlReader(() => ({ items: [] }))
    const missing = await runChannelOrder({ submittedBy: 'test-bot', trialControlWorkKey: CONTROL_KEY })
    expect(missing).toMatchObject({ ok: false, code: 'failed' })
    expect(missing.detail).toContain('对照记录')
    expect(requests).toHaveLength(0)
    expect(store.candidateDetail(id)).toMatchObject({ status: 'pooled' })
    expect(countOf(database, 'publish_post')).toBe(0)
  })

  const NO_GATE_PAYLOAD = {
    schema: 3,
    news: {
      itemId: 'item-old', title: '对照素材标题', body: '对照素材正文原文',
      publishedAt: '2026-12-26T10:00:00.000Z', url: 'https://example.com/old', source: 'news'
    },
    reader: { message: '读者原话' },
    seedCandidates: [{ candidateId: 'cand-old', pool: 'material', role: 'primary', title: '对照素材标题', text: '对照素材正文原文' }],
    plan: { form: 'opinion-comment', writer: '墨鳞 · 观点评论', defaulted: false },
    steps: [
      {
        index: 0, name: '初判', at: '2026-12-26T10:50:59.691Z',
        data: '【初判】能写：ETH 永续多头正在平仓离场', fields: { verdict: '能写', reason: null, aspects: null, form: null }
      },
      { index: 7, name: '正文', at: '2026-12-26T11:00:00.000Z', data: '正文' }
    ],
    sourcePack: CONTROL_PAYLOAD.sourcePack
  }

  it('对照记录缺 gate 结论：只读最新 succeeded 版旧初判与 plan 构造 frozenInitialConclusion，不改 seed、不伪造 gate', async () => {
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(requests))
    setPostgenTrialControlReader(() => ({
      items: [
        {
          status: 'succeeded', revision: 17, seq: 100,
          payload: { ...NO_GATE_PAYLOAD, steps: [{ ...NO_GATE_PAYLOAD.steps[0], data: '【初判】能写：更早的成功版' }] }
        },
        {
          status: 'running', revision: 19, seq: 102,
          payload: { ...NO_GATE_PAYLOAD, steps: [{ ...NO_GATE_PAYLOAD.steps[0], data: '【初判】能写：更晚的运行中版' }] }
        },
        { status: 'succeeded', revision: 18, seq: 101, payload: NO_GATE_PAYLOAD }
      ]
    }))
    const result = await runChannelOrder({ submittedBy: 'test-bot', trialControlWorkKey: CONTROL_KEY })
    expect(result).toEqual({ ok: true, code: 'started' })
    expect(requests).toHaveLength(1)
    expect(requests[0]!.seedCandidates).toEqual(NO_GATE_PAYLOAD.seedCandidates)
    expect((requests[0] as unknown as Readonly<{ trial?: unknown }>).trial).toEqual({
      controlWorkKey: CONTROL_KEY,
      frozenInitialConclusion: {
        text: '【初判】能写：ETH 永续多头正在平仓离场',
        at: '2026-12-26T10:50:59.691Z',
        revision: 18,
        seq: 101,
        verdict: '能写',
        reason: null,
        plan: { form: 'opinion-comment', writer: '墨鳞 · 观点评论', defaulted: false }
      }
    })
  })

  it('缺 gate 结论但旧初判不正向 / plan 不可读 / 无 succeeded 版：failed，不建单、不代造', async () => {
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(requests))
    const expectFail = async (items: ReadonlyArray<Readonly<Record<string, unknown>>>, fragment: string): Promise<void> => {
      setPostgenTrialControlReader(() => ({ items }))
      const result = await runChannelOrder({ submittedBy: 'test-bot', trialControlWorkKey: CONTROL_KEY })
      expect(result).toMatchObject({ ok: false, code: 'failed' })
      expect(result.detail ?? '').toContain(fragment)
    }
    await expectFail([{
      status: 'succeeded', revision: 1, seq: 1,
      payload: {
        ...NO_GATE_PAYLOAD,
        steps: [{
          ...NO_GATE_PAYLOAD.steps[0],
          data: '【初判】不能：旧素材已过时效',
          fields: { verdict: '不能', reason: '旧素材已过时效', aspects: null, form: null }
        }]
      }
    }], '正向结论')
    await expectFail([{ status: 'succeeded', revision: 1, seq: 1, payload: { ...NO_GATE_PAYLOAD, plan: undefined } }], 'plan')
    await expectFail([{ status: 'failed', revision: 1, seq: 1, payload: NO_GATE_PAYLOAD }], 'succeeded')
    expect(requests).toHaveLength(0)
  })
})

describe('§9.14 频道 A：带素材/观点直起单', () => {
  it('未命中池的原始素材：直起单 originKind=reader、不建候选/不写候选池/不过 gate；seed 合成 channel id + origin channel，无 gate 结论', async () => {
    const { database } = seeded()
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(requests))
    const result = await runChannelOrder({
      submittedBy: 'test-bot',
      materialTitle: '一条原始素材',
      materialBody: '原始正文原文',
      materialItemId: 'item-raw-1',
      materialSourceLabel: '来源',
      materialSourceKind: 'news',
      readerMessage: '读者原话：写短点'
    })
    expect(result).toEqual({ ok: true, code: 'started' })
    expect(countOf(database, 'we_media_candidate')).toBe(0)
    expect(countOf(database, 'we_media_candidate_decision')).toBe(0)
    const post = database.prepare('select origin_kind, origin_ref, state from publish_post where id = ?').get('postgen:channel@2026-12-25T00:00:00.000Z') as Record<string, unknown>
    expect(post).toMatchObject({ origin_kind: 'reader', origin_ref: 'item-raw-1', state: 'writing' })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({
      originPool: 'material', title: '一条原始素材', body: '原始正文原文', itemId: 'item-raw-1',
      source: 'news', readerMessage: '读者原话：写短点'
    })
    expect(requests[0]!.seedCandidates).toHaveLength(1)
    expect(requests[0]!.seedCandidates![0]).toMatchObject({
      pool: 'material', role: 'primary', origin: 'channel', title: '一条原始素材', text: '原始正文原文', candidateId: expect.stringMatching(/^channel:/u)
    })
    expect(requests[0]!.seedCandidates![0]!.gateConclusion).toBeUndefined()
  })

  it('只有观点：view 主内容 originPool=view、source=external、无 itemId；观点合成 seed origin channel', async () => {
    const { database } = seeded()
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(requests))
    const result = await runChannelOrder({
      submittedBy: 'test-bot',
      viewpointTitle: '读者观点',
      viewpointBody: '观点正文',
      viewpointUrl: 'https://x.com/a/status/9'
    })
    expect(result).toEqual({ ok: true, code: 'started' })
    expect(countOf(database, 'we_media_candidate')).toBe(0)
    expect(requests[0]).toMatchObject({
      originPool: 'view', title: '读者观点', body: '观点正文', url: 'https://x.com/a/status/9', source: 'external'
    })
    expect(requests[0]!.itemId).toBeUndefined()
    expect(requests[0]!.seedCandidates).toMatchObject([{
      role: 'primary', pool: 'view', origin: 'channel', text: '观点正文'
    }])
  })

  it('素材+观点：素材主 + 观点作补充 role=view；两者都进 seed', async () => {
    const { database } = seeded()
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(requests))
    await runChannelOrder({
      submittedBy: 'test-bot',
      materialTitle: '素材标题', materialBody: '素材正文',
      viewpointTitle: '观点标题', viewpointBody: '观点正文'
    })
    expect(countOf(database, 'we_media_candidate')).toBe(0)
    expect(requests[0]!.originPool).toBe('material')
    expect(requests[0]!.seedCandidates!.map((seed) => ({ role: seed.role, pool: seed.pool, origin: seed.origin }))).toEqual([
      { role: 'primary', pool: 'material', origin: 'channel' },
      { role: 'view', pool: 'view', origin: 'channel' }
    ])
  })

  it('命中池候选：pickCandidateDirect(reason=channel-direct) + 真候选 id + gate 结论挂 seed；在编行 originKind=candidate', async () => {
    const { database, store, state } = seeded()
    const id = pooledCandidate(database, store, state, 'hit')
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(requests))
    const result = await runChannelOrder({
      submittedBy: 'test-bot',
      materialTitle: '候选 hit', materialBody: '候选 hit',
      materialItemId: 'item-hit'
    })
    expect(result).toEqual({ ok: true, code: 'started' })
    expect(countOf(database, 'we_media_candidate')).toBe(1)
    expect(store.candidateDetail(id)).toMatchObject({
      status: 'picked', recentDecision: { kind: 'pick', reason: 'channel-direct', decidedBy: 'user' }
    })
    expect(requests[0]!.seedCandidates).toMatchObject([{
      candidateId: id, role: 'primary', pool: 'material', gateConclusion: {
        canWrite: 'writable', validityKind: 'duration', reason: '可写', scoreTotal: 69, decidedAt: NOW + 1_000
      }
    }])
    expect(requests[0]!.seedCandidates![0]!.origin).toBeUndefined()
    const post = database.prepare('select origin_kind, origin_ref from publish_post where id = ?').get('postgen:channel@2026-12-25T00:00:00.000Z') as Record<string, unknown>
    expect(post).toMatchObject({ origin_kind: 'candidate', origin_ref: id })
  })

  it('命中池候选但 CAS 失败 → busy，不退回原始素材另起一单', async () => {
    const { database, store, state } = seeded()
    pooledCandidate(database, store, state, 'lost')
    const base = createCandidateToolPort(store)
    setCandidateToolPort({ ...base, pickCandidateDirect: () => ({ ok: false, reason: 'gone' }) })
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(requests))
    expect(await runChannelOrder({ submittedBy: 'test-bot', materialTitle: '素材', materialBody: '素材正文', materialItemId: 'item-lost' }))
      .toEqual({ ok: false, code: 'busy' })
    expect(requests).toHaveLength(0)
    expect(countOf(database, 'publish_post')).toBe(0)
  })

  it('给了字段但无正文无链接 → needs-material；不回退 B、不建单', async () => {
    const { database } = seeded()
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(requests))
    expect(await runChannelOrder({ submittedBy: 'test-bot', materialTitle: '只有标题', viewpointTitle: '也只有标题' }))
      .toEqual({ ok: false, code: 'needs-material' })
    expect(requests).toHaveLength(0)
    expect(countOf(database, 'publish_post')).toBe(0)
  })

  it('needs-material 按部分判定：素材只有标题+观点可用 / 观点只有标题+素材可用都拒，不悄悄起单或丢观点', async () => {
    const { database } = seeded()
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(requests))
    expect(await runChannelOrder({
      submittedBy: 'test-bot', materialTitle: '只有素材标题', viewpointTitle: '观点', viewpointBody: '可用观点正文'
    })).toEqual({ ok: false, code: 'needs-material' })
    expect(await runChannelOrder({
      submittedBy: 'test-bot', materialTitle: '素材', materialBody: '可用素材正文', viewpointTitle: '只有观点标题'
    })).toEqual({ ok: false, code: 'needs-material' })
    expect(requests).toHaveLength(0)
    expect(countOf(database, 'publish_post')).toBe(0)
  })

  it('时效硬闸 refused：runner 未 onStart 返回 ok+0s → refused + detail，不建群/无在编单/命中候选回滚 pooled', async () => {
    const { database, store, state } = seeded()
    const id = pooledCandidate(database, store, state, 'stale')
    setPostGenerationRunner(async () => ({ ok: true, detail: '不能：事件已过时效（01-10 距今 338 天）', seconds: 0 }))
    const result = await runChannelOrder({ submittedBy: 'test-bot', materialTitle: '素材', materialBody: '素材正文', materialItemId: 'item-stale' })
    expect(result).toEqual({ ok: false, code: 'refused', detail: '不能：事件已过时效（01-10 距今 338 天）' })
    expect(countOf(database, 'publish_post')).toBe(0)
    expect(store.candidateDetail(id)?.status).toBe('pooled')
  })

  it('runner 未接线 → not-wired；不建候选/不建单', async () => {
    const { database } = seeded()
    setPostGenerationRunner(undefined)
    expect(await runChannelOrder({ submittedBy: 'test-bot', materialTitle: '素材', materialBody: '素材正文' }))
      .toMatchObject({ ok: false, code: 'not-wired' })
    expect(countOf(database, 'publish_post')).toBe(0)
  })
})

describe('§9.14 频道 B：无素材/观点 → 同一 pick 请求', () => {
  it('无任何素材/观点字段 → 调共享 pick 请求（带 readerMessage），handed→started；不写候选池', async () => {
    const { database } = seeded()
    const calls: Array<Readonly<{ readerMessage?: string }> | undefined> = []
    setPostCandidatePickRequest(async (input) => {
      calls.push(input)
      return { ok: true, code: 'handed' }
    })
    const result = await runChannelOrder({ submittedBy: 'test-bot', readerMessage: '随便来一篇' })
    expect(result).toEqual({ ok: true, code: 'started' })
    expect(calls).toEqual([{ readerMessage: '随便来一篇' }])
    expect(countOf(database, 'we_media_candidate')).toBe(0)
  })

  it('B 透传 scoring/empty/unreadable/busy/failed/not-wired；pick 端口未接→not-wired', async () => {
    seeded()
    for (const code of ['scoring', 'empty', 'unreadable', 'busy', 'failed', 'not-wired'] as const) {
      setPostCandidatePickRequest(async () => ({ ok: false, code }))
      expect(await runChannelOrder({ submittedBy: 'test-bot' })).toMatchObject({ ok: false, code })
    }
    setPostCandidatePickRequest(undefined)
    expect(await runChannelOrder({ submittedBy: 'test-bot' })).toMatchObject({ ok: false, code: 'not-wired' })
  })

  it('§2.39.2/PRD v62 频道 B 走按钮同款按分选材并判 off-board：掉榜热点跳过改选下一条；只剩掉榜回 empty', async () => {
    const { database, store, state } = seeded()
    const off = pooledCandidate(database, store, state, 'b-hot-off', {
      sourceRef: 'square-hot-topic:slug-off', sourceKind: 'analysis'
    })
    const normal = pooledCandidate(database, store, state, 'b-normal', {
      sourceRef: 'topic:normal', sourceKind: 'analysis'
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
    setPostCandidatePickRequest(createCandidatePickRequest())
    const requests: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(requests))
    expect(await runChannelOrder({ submittedBy: 'test-bot' })).toEqual({ ok: true, code: 'started' })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ body: '候选 b-normal' })
    expect(store.candidateDetail(off)?.status).toBe('pooled')
    expect(store.candidateDetail(normal)?.status).toBe('picked')

    const second = seeded()
    const onlyOff = pooledCandidate(second.database, second.store, second.state, 'b-only-off', {
      sourceRef: 'square-hot-topic:slug-off', sourceKind: 'analysis'
    })
    setPostCandidatePickRequest(createCandidatePickRequest())
    const reqs2: PostGenerationRequest[] = []
    setPostGenerationRunner(runnerCapturing(reqs2))
    expect(await runChannelOrder({ submittedBy: 'test-bot' })).toEqual({ ok: false, code: 'empty' })
    expect(reqs2).toHaveLength(0)
    expect(second.store.candidateDetail(onlyOff)?.status).toBe('pooled')
  })

  it('单飞锁：A 在途时另一个 A 与按钮 pick 请求都 busy；A 返回后恢复', async () => {
    const { database, store, state } = seeded()
    pooledCandidate(database, store, state, 'lock-cand')
    let releaseA: ((key: string) => void) | undefined
    setPostGenerationRunner((request) => {
      releaseA = (key) => { request?.onStart?.(key) }
      return new Promise(() => {})
    })
    const first = runChannelOrder({ submittedBy: 'test-bot', materialTitle: 'A', materialBody: 'A 正文' })
    setPostCandidatePickRequest(createCandidatePickRequest())
    expect(await runChannelOrder({ submittedBy: 'test-bot', materialTitle: 'A2', materialBody: 'A2 正文' }))
      .toEqual({ ok: false, code: 'busy' })
    expect(await createCandidatePickRequest()()).toEqual({ ok: false, code: 'busy' })
    releaseA?.('postgen:lock@2026-12-25T00:00:00.000Z')
    expect(await first).toEqual({ ok: true, code: 'started' })
  })

  it('§9.36.3 频道 A 命中池内热点但解读未到：writeTriggerOf defer → failed，不建单不调模型', async () => {
    const { database, store, state } = seeded()
    const id = pooledCandidate(database, store, state, 'hot-pending', {
      sourceRef: 'square-hot-topic:slug-pending', sourceKind: 'analysis',
      text: '#热点（币安广场热榜第 1 名）\n\n#热点 · https://www.binance.com/zh-CN/square/hashtag/pending'
    })
    let runs = 0
    setPostGenerationRunner((request) => {
      runs += 1
      request?.onStart?.('postgen:never@2026-12-25T00:00:00.000Z')
      return new Promise(() => {})
    })
    const result = await runChannelOrder({
      submittedBy: 'test-bot',
      materialTitle: '热点素材',
      materialBody: '热点正文',
      materialItemId: 'square-hot-topic:slug-pending'
    })
    expect(result).toMatchObject({ ok: false, code: 'failed', detail: 'write-trigger:interpretation-pending' })
    expect(runs).toBe(0)
    expect(store.candidateDetail(id)?.status).toBe('pooled')
    expect(countOf(database, 'publish_post')).toBe(0)
  })

  it('§2.39.2/PRD v62 频道 A 命中池内掉榜热点候选不判 off-board：按右键同款可起', async () => {
    const { database, store, state } = seeded()
    const id = pooledCandidate(database, store, state, 'a-hot-off', {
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
    setPostGenerationRunner(runnerCapturing(requests))
    const result = await runChannelOrder({
      submittedBy: 'test-bot',
      materialTitle: '候选 a-hot-off',
      materialBody: '候选 a-hot-off',
      materialItemId: 'square-hot-topic:slug-off'
    })
    expect(result).toEqual({ ok: true, code: 'started' })
    expect(requests).toHaveLength(1)
    expect(requests[0]!.seedCandidates).toMatchObject([{ candidateId: id, role: 'primary' }])
    expect(store.candidateDetail(id)).toMatchObject({
      status: 'picked', recentDecision: { kind: 'pick', reason: 'channel-direct' }
    })
  })
})
