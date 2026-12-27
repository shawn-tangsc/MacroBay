import { DatabaseSync } from 'node:sqlite'

import { capabilityAgentRoles } from '@capabilities/generated/capabilityAgentRoles'
import { afterEach, describe, expect, it } from 'vitest'

import { CANDIDATE_SOURCE_SYNC_INTERVAL_MS, WE_MEDIA_CANDIDATE_SOURCE_SYNC_JOB } from '../contracts/candidateJobIds'
import {
  registerPostCandidateSourceReadPort,
  type PostCandidateSourceBloggerFeed,
  type PostCandidateSourceBloggerPost,
  type PostCandidateSourceNewHotTopicItem,
  type PostCandidateSourceNewHotTopicsFeed,
  type PostCandidateSourceNewHotTopicsQuery,
  type PostCandidateSourceNewsMaterial,
  type PostCandidateSourceNewsMaterialsQuery,
  type PostCandidateSourceNewsMaterialsView,
  type PostCandidateSourceReadPort,
  type PostCandidateSourceWorthyItem,
  type PostCandidateSourceWorthyView
} from '../contracts/candidateSourcePort'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { applyCandidateJobSchedules } from './candidateJobSchedule'
import { setCandidateJobPort, type CandidateJobPort } from './candidateJobPorts'
import { CANDIDATE_NEWS_WINDOW_MS, runCandidateSourceSyncJob } from './candidateSourceSyncJob'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'
import { handleSubmitPostCandidate } from './toolHandlers'

const NOW = 100_000_000_000
const NEWS_SINCE = new Date(NOW - CANDIDATE_NEWS_WINDOW_MS).toISOString()

function seeded() {
  const database = new DatabaseSync(':memory:')
  const store = createPublishBoardStore(database, () => NOW)
  const enqueued = { gate: 0 }
  const jobPort: CandidateJobPort = {
    enqueueGate: async () => { enqueued.gate += 1 },
    hasInFlightGate: () => store.inFlightGateId() !== undefined,
    hasPendingGate: () => store.hasPendingGate(),
    claimNextGate: (sessionId) => store.claimNextPendingGate(sessionId),
    failGate: (failure) => store.failGateCandidate(failure),
    sweepGateTimeouts: (timeoutMs) => store.sweepTimedOutGates(timeoutMs),
    expireCandidates: () => store.expireCandidates().expired,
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
  return { database, store, enqueued }
}

function candidateIds(database: DatabaseSync, pool: 'material' | 'view'): string[] {
  return (database.prepare('select id from we_media_candidate where pool = ? order by id').all(pool) as unknown as Array<{ id: string }>).map((row) => row.id)
}

function idempotencyKeyOf(database: DatabaseSync, id: string): string | undefined {
  return (database.prepare('select idempotency_key from we_media_candidate where id = ?').get(id) as { idempotency_key?: string | null } | undefined)?.idempotency_key ?? undefined
}

function countOf(database: DatabaseSync, table: string): number {
  return Number((database.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n)
}

function fakeLog() {
  const entries: Array<{ level: string; message: string; metadata?: Record<string, unknown> }> = []
  return {
    entries,
    log: async (entry: { level: 'debug' | 'info' | 'warn' | 'error'; message: string; metadata?: Record<string, unknown> }) => {
      entries.push(entry)
    }
  }
}

const hotTopicProof = {
  sourceName: 'CoinDesk',
  sourceUrl: 'https://www.coindesk.com/markets/hot-topic/',
  evidence: 'Bitcoin ETF inflows returned on Friday.',
  evidenceKind: 'fetched-article' as const,
  fetchedAt: '2026-12-24T02:00:00.000Z'
}
const worthyFactLine = '热点 A（币安广场热榜第 1 名 · 浏览 100）'
const worthyText = `${worthyFactLine}\n\n来源：CoinDesk · Bitcoin ETF inflows returned on Friday.\n\n热点解读正文\n\n值得发帖：影响价格交易`

const worthyItem: PostCandidateSourceWorthyItem = {
  slug: 'topic-a', topicTag: '热点 A', topicUrl: 'https://www.binance.com/square/topic/a', rank: 1,
  discussingCount: 100, importance: 3, eventKind: 'listing',
  interpretation: '热点解读正文', postReason: '值得发帖：影响价格交易', interpretedAt: '2026-12-24T00:00:00.000Z',
  proof: hotTopicProof, proofEligible: true
}
const bloggerPost: PostCandidateSourceBloggerPost = {
  id: 'p1', handle: 'Cobie', postedAt: '2026-12-24T01:00:00.000Z',
  url: 'https://x.com/Cobie/status/p1', text: '博主观点正文', textState: 'available'
}
const newsItem: PostCandidateSourceNewsMaterial = {
  itemId: 'news-1', title: '中文标题', text: '申猴判读原话',
  url: 'https://example.com/news/1', sourceId: 'src-1', sourceName: '来源 A',
  publishedAt: '2026-12-24T02:00:00.000Z', judgedAt: '2026-12-24T02:10:00.000Z', confirmation: 'rumor'
}
const newsNoUrl: PostCandidateSourceNewsMaterial = {
  itemId: 'news-2', title: '无链接新闻', text: '事实文本原话',
  sourceId: 'src-2', judgedAt: '2026-12-24T02:20:00.000Z'
}
const newsEmpty = (): PostCandidateSourceNewsMaterialsView => ({ state: 'empty', cause: 'no-judged' })
const newHotEmpty = (): PostCandidateSourceNewHotTopicsFeed => ({ state: 'empty', cause: 'no-new-topics' })

const newHotItem: PostCandidateSourceNewHotTopicItem = {
  slug: 'new-topic', topicTag: '#新话题', topicUrl: 'https://www.binance.com/square/topic/new-topic',
  rank: 2, discussingCount: 1234567, firstCapturedAt: '2026-12-24T02:30:00.000Z',
  proof: hotTopicProof
}

const newHotAvailable = (
  items: readonly PostCandidateSourceNewHotTopicItem[] = [newHotItem]
): PostCandidateSourceNewHotTopicsFeed => ({ state: 'available', items })

const worthyAvailable = (items: readonly PostCandidateSourceWorthyItem[] = [worthyItem], stale = false): PostCandidateSourceWorthyView => ({
  state: 'available', capturedAt: '2026-12-24T02:00:00.000Z', stale, items
})

describe('§9.61.4 热点掉榜主动移出（同轮 5 分钟来源同步）', () => {
  it('榜可核且非 stale：仅 pooled 的不在榜热点标 discarded 留痕；picked 不动；stale 不误移', async () => {
    const { database, store, enqueued } = seeded()
    const { log } = fakeLog()
    const pooledHot = async (slug: string): Promise<string> => {
      const submitted = await handleSubmitPostCandidate({
        pool: 'material', contentKind: 'link', text: `热点 ${slug}`, title: slug,
        url: `https://www.binance.com/square/topic/${slug}`,
        providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
        sourceKind: 'analysis', sourceRef: `square-hot-topic:${slug}`, sourceLabel: slug,
        idempotencyKey: `hot-topic:${slug}`
      }) as { candidateId: string }
      const session = `sess-${slug}`
      expect(store.claimNextPendingGate(session)?.candidate.id).toBe(submitted.candidateId)
      expect(store.decideCandidate({
        candidateId: submitted.candidateId, sessionId: session, outcome: 'accept', canWrite: 'writable',
        validityKind: 'duration', validityHours: 12,
        score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, reason: '可写'
      })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
      return submitted.candidateId
    }
    const drop = await pooledHot('drop-off')
    const keep = await pooledHot('keep-on')
    const picked = await pooledHot('picked-off')
    database.prepare("update we_media_candidate set status = 'picked', picked_post_id = 'post-p', picked_by = 'user', picked_at = ? where id = ?").run(NOW, picked)
    const base = portOf({ state: 'empty', cause: 'no-worthy' }, { state: 'empty', cause: 'no-posts' }, newsEmpty())
    const stalePort = {
      ...base,
      readHotTopicBoard: async () => ({
        state: 'available' as const, capturedAt: '2026-12-27T00:00:00.000Z', stale: true,
        items: [{ slug: 'keep-on', topicTag: '#keep-on', topicUrl: 'https://www.binance.com/square/topic/keep-on', rank: 1 }]
      })
    } as PostCandidateSourceReadPort
    // 旧榜/stale：不把不在榜的当成掉榜。
    await runCandidateSourceSyncJob({ log }, { port: stalePort, now: () => NOW + 1_000 })
    expect(store.candidateDetail(drop)?.status).toBe('pooled')
    expect(store.candidateDetail(picked)?.status).toBe('picked')
    expect(enqueued.gate).toBe(3)

    const freshPort = {
      ...base,
      readHotTopicBoard: async () => ({
        state: 'available' as const, capturedAt: '2026-12-27T00:00:00.000Z', stale: false,
        items: [{ slug: 'keep-on', topicTag: '#keep-on', topicUrl: 'https://www.binance.com/square/topic/keep-on', rank: 1 }]
      })
    } as PostCandidateSourceReadPort
    await runCandidateSourceSyncJob({ log }, { port: freshPort, now: () => NOW + 2_000 })
    expect(store.candidateDetail(drop)).toMatchObject({
      status: 'discarded', statusReason: '热点已掉榜，移出候选池'
    })
    expect(store.candidateDetail(drop)?.recentDecision).toMatchObject({
      kind: 'discard', fromStatus: 'pooled', toStatus: 'discarded',
      outcome: 'hot-topic-off-board', reason: '热点已掉榜，移出候选池',
      decidedByKind: 'system', decidedBy: 'candidate-source-sync'
    })
    expect(store.candidateDetail(keep)?.status).toBe('pooled')
    expect(store.candidateDetail(picked)?.status).toBe('picked')
    // 幂等重跑：已 discarded 不再命中，不重复决策。
    const decisionsBefore = decisionCountOf(database, drop)
    await runCandidateSourceSyncJob({ log }, { port: freshPort, now: () => NOW + 3_000 })
    expect(decisionCountOf(database, drop)).toBe(decisionsBefore)
    // 榜 unavailable / empty：不误移。
    const drop2 = await pooledHot('drop-unavailable')
    const unavailablePort = {
      ...base,
      readHotTopicBoard: async () => ({ state: 'unavailable' as const, reason: 'down' })
    } as PostCandidateSourceReadPort
    await runCandidateSourceSyncJob({ log }, { port: unavailablePort, now: () => NOW + 4_000 })
    expect(store.candidateDetail(drop2)?.status).toBe('pooled')
    const emptyPort = {
      ...base,
      readHotTopicBoard: async () => ({ state: 'empty' as const, cause: 'not-captured' })
    } as PostCandidateSourceReadPort
    await runCandidateSourceSyncJob({ log }, { port: emptyPort, now: () => NOW + 5_000 })
    expect(store.candidateDetail(drop2)?.status).toBe('pooled')
  })
})
const bloggerAvailable = (items: readonly PostCandidateSourceBloggerPost[] = [bloggerPost], nextCursor?: string): PostCandidateSourceBloggerFeed => ({
  state: 'available', asOf: '2026-12-24T02:00:00.000Z', generatedAt: '2026-12-24T02:00:00.000Z', items,
  ...(nextCursor === undefined ? {} : { nextCursor })
})

type Asyncish<T> = T | (() => Promise<T>)

function portOf(
  worthy: Asyncish<PostCandidateSourceWorthyView>,
  blogger: Asyncish<PostCandidateSourceBloggerFeed>,
  news: Asyncish<PostCandidateSourceNewsMaterialsView> | null = newsEmpty(),
  newHot: Asyncish<PostCandidateSourceNewHotTopicsFeed> | null = newHotEmpty()
): PostCandidateSourceReadPort {
  const base = {
    readWorthyTopics: async () => (typeof worthy === 'function' ? worthy() : worthy),
    readBloggerPosts: async () => (typeof blogger === 'function' ? blogger() : blogger)
  }
  if (news === null) return base as unknown as PostCandidateSourceReadPort
  return {
    ...base,
    readNewsMaterials: async () => (typeof news === 'function' ? news() : news),
    ...(newHot === null ? {} : { readNewHotTopics: async () => (typeof newHot === 'function' ? newHot() : newHot) })
  }
}

function rowOf(database: DatabaseSync, id: string): Record<string, unknown> {
  return database.prepare('select * from we_media_candidate where id = ?').get(id) as Record<string, unknown>
}

function decisionCountOf(database: DatabaseSync, candidateId: string): number {
  return Number((database.prepare('select count(*) as n from we_media_candidate_decision where candidate_id = ?').get(candidateId) as { n: number }).n)
}

afterEach(() => {
  setCandidateToolPort(undefined)
  setCandidateJobPort(undefined)
  registerPostCandidateSourceReadPort(undefined)
})

describe('申猴候选来源同步（we-media.candidate-source-sync，PRD v22）', () => {
  it('worthy、博主帖、新闻素材都按定稿映射入池 pending_gate，并各入队一次初读', async () => {
    const { database, store, enqueued } = seeded()
    const { log } = fakeLog()
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(worthyAvailable(), bloggerAvailable(), { state: 'available', items: [newsItem] }),
      now: () => NOW
    })
    expect(enqueued.gate).toBe(3)
    const monkeyTitle = capabilityAgentRoles.find((role) => role.agentId === 'zodiac-monkey')?.title
    expect(monkeyTitle).toBeDefined()

    const worthy = candidateIds(database, 'material').find((id) => store.candidateDetail(id)?.sourceRef === 'square-hot-topic:topic-a')!
    expect(store.candidateDetail(worthy)).toMatchObject({
      status: 'pending_gate', pool: 'material', contentKind: 'link',
      text: worthyText, title: '热点 A',
      url: 'https://www.coindesk.com/markets/hot-topic/',
      sourceKind: 'analysis', sourceRef: 'square-hot-topic:topic-a', sourceLabel: '热点 A',
      eventAt: Date.parse('2026-12-24T00:00:00.000Z'),
      providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: monkeyTitle
    })
    expect(idempotencyKeyOf(database, worthy)).toBe('hot-topic:topic-a')

    const view = candidateIds(database, 'view')
    expect(view).toHaveLength(1)
    expect(store.candidateDetail(view[0]!)).toMatchObject({
      status: 'pending_gate', pool: 'view', contentKind: 'link',
      title: '@Cobie 的博主帖（观点）', text: '博主观点正文', url: 'https://x.com/Cobie/status/p1',
      sourceKind: 'external', sourceRef: 'x-post:p1', sourceLabel: '@Cobie',
      sourcePublishedAt: Date.parse('2026-12-24T01:00:00.000Z'),
      providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: monkeyTitle
    })
    expect(idempotencyKeyOf(database, view[0]!)).toBe('x-post:p1')

    const news = candidateIds(database, 'material').find((id) => store.candidateDetail(id)?.sourceRef === 'news-1')!
    expect(store.candidateDetail(news)).toMatchObject({
      status: 'pending_gate', pool: 'material', contentKind: 'link',
      title: '中文标题', text: '申猴判读原话', url: 'https://example.com/news/1',
      sourceKind: 'news', sourceRef: 'news-1', sourceLabel: '来源 A',
      sourcePublishedAt: Date.parse('2026-12-24T02:00:00.000Z'),
      providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: monkeyTitle
    })
    expect(idempotencyKeyOf(database, news)).toBe('news:news-1')
    expect(store.candidateDetail(news)?.eventAt).toBeUndefined()
  })

  it('同一幂等键重复 tick（含 worthy 重判新 interpretedAt 同 slug）不重复入池/decision/入队', async () => {
    const { database, enqueued } = seeded()
    const { log } = fakeLog()
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(worthyAvailable(), bloggerAvailable(), { state: 'available', items: [newsItem] }),
      now: () => NOW
    })
    const candidates = countOf(database, 'we_media_candidate')
    const decisions = countOf(database, 'we_media_candidate_decision')
    expect(candidates).toBe(3)
    expect(enqueued.gate).toBe(3)
    const rejudged = { ...worthyItem, interpretedAt: '2026-12-24T03:00:00.000Z', interpretation: '重判后的解读' }
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(worthyAvailable([rejudged]), bloggerAvailable(), { state: 'available', items: [newsItem] }),
      now: () => NOW + 1_000
    })
    expect(countOf(database, 'we_media_candidate')).toBe(candidates)
    expect(countOf(database, 'we_media_candidate_decision')).toBe(decisions)
    expect(enqueued.gate).toBe(3)
    const worthy = candidateIds(database, 'material').find((id) => idempotencyKeyOf(database, id) === 'hot-topic:topic-a')!
    const rejudgedText = (database.prepare('select text from we_media_candidate where id = ?').get(worthy) as { text: string }).text
    expect(rejudgedText).toContain('重判后的解读')
    expect(rejudgedText).toContain(worthyFactLine)
    expect(rejudgedText).toContain('来源：CoinDesk · Bitcoin ETF inflows returned on Friday.')
  })

  it('worthy stale 跳过、empty 无动作；博主帖 empty 无动作；新闻 empty 无动作', async () => {
    const { database } = seeded()
    const { log, entries } = fakeLog()
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(worthyAvailable([worthyItem], true), { state: 'empty', cause: 'no-posts' }),
      now: () => NOW
    })
    expect(countOf(database, 'we_media_candidate')).toBe(0)
    expect(entries.some((entry) => entry.message.includes('stale'))).toBe(true)
    await runCandidateSourceSyncJob({ log }, {
      port: portOf({ state: 'empty', cause: 'no-worthy' }, { state: 'empty', cause: 'no-whitelist' }, newsEmpty()),
      now: () => NOW
    })
    expect(countOf(database, 'we_media_candidate')).toBe(0)
  })

  it('worthy 缺 interpretedAt/interpretation 跳过；博主帖 unreadable/空跳过；新闻缺 title/text 跳过；其余照常入池', async () => {
    const { database, enqueued } = seeded()
    const { log } = fakeLog()
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(
        worthyAvailable([
          worthyItem,
          { ...worthyItem, slug: 'no-time', interpretedAt: undefined },
          { ...worthyItem, slug: 'no-text', interpretation: '  ' }
        ]),
        bloggerAvailable([
          bloggerPost,
          { ...bloggerPost, id: 'p2', text: '', textState: 'unreadable' },
          { ...bloggerPost, id: 'p3', text: '   ' }
        ]),
        { state: 'available', items: [newsItem, { ...newsItem, itemId: 'empty-title', title: '  ' }, { ...newsItem, itemId: 'empty-text', text: '' }] }
      ),
      now: () => NOW
    })
    expect(candidateIds(database, 'material')).toHaveLength(2)
    expect(candidateIds(database, 'view')).toHaveLength(1)
    expect(enqueued.gate).toBe(3)
  })

  it('读口 unavailable 记 warn 不写（读不到不是空）；其它读口可用仍照常入池', async () => {
    const { database, enqueued } = seeded()
    const { log, entries } = fakeLog()
    await runCandidateSourceSyncJob({ log }, {
      port: portOf({ state: 'unavailable', reason: 'store-offline' }, bloggerAvailable(), { state: 'unavailable', reason: 'news-db-offline' }),
      now: () => NOW
    })
    expect(candidateIds(database, 'material')).toHaveLength(0)
    expect(candidateIds(database, 'view')).toHaveLength(1)
    expect(enqueued.gate).toBe(1)
    expect(entries.some((entry) => entry.level === 'warn' && entry.message.includes('worthy topics unavailable'))).toBe(true)
    expect(entries.some((entry) => entry.level === 'warn' && entry.message.includes('news materials unavailable'))).toBe(true)
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(worthyAvailable([]), { state: 'unavailable', reason: 'x-bloggers-off' }),
      now: () => NOW
    })
    expect(candidateIds(database, 'view')).toHaveLength(1)
    expect(entries.some((entry) => entry.level === 'warn' && entry.message.includes('blogger posts unavailable'))).toBe(true)
  })

  it('读口未接线 → unavailable 处理并记 warn，不写任何候选', async () => {
    const { database } = seeded()
    const { log, entries } = fakeLog()
    await runCandidateSourceSyncJob({ log })
    expect(countOf(database, 'we_media_candidate')).toBe(0)
    expect(entries.some((entry) => entry.level === 'warn' && entry.message === 'candidate source: port not wired')).toBe(true)
  })

  it('新闻读口未落地（缺 readNewsMaterials 方法）→ 记 warn 不写，其它来源照常', async () => {
    const { database } = seeded()
    const { log, entries } = fakeLog()
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(worthyAvailable(), bloggerAvailable(), null),
      now: () => NOW
    })
    expect(candidateIds(database, 'view')).toHaveLength(1)
    expect(entries.some((entry) => entry.level === 'warn' && entry.message === 'candidate source: news materials unavailable')).toBe(true)
  })

  it('逐条失败只记日志不阻断其它条目', async () => {
    const { database, enqueued } = seeded()
    const { log, entries } = fakeLog()
    const submit = async (candidate: Record<string, unknown>): Promise<unknown> => {
      if (candidate.sourceRef === 'square-hot-topic:topic-a') throw new Error('boom')
      return handleSubmitPostCandidate(candidate)
    }
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(worthyAvailable([worthyItem, { ...worthyItem, slug: 'topic-b', topicTag: '热点 B' }]), bloggerAvailable()),
      submit,
      now: () => NOW
    })
    expect(candidateIds(database, 'material')).toHaveLength(1)
    expect(candidateIds(database, 'view')).toHaveLength(1)
    expect(enqueued.gate).toBe(2)
    expect(entries.some((entry) => entry.level === 'warn' && entry.message === 'candidate source: submit failed')).toBe(true)
  })

  it('读口抛错记 warn 不阻断另一读口', async () => {
    const { database } = seeded()
    const { log, entries } = fakeLog()
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(async () => { throw new Error('worthy-down') }, bloggerAvailable()),
      now: () => NOW
    })
    expect(candidateIds(database, 'view')).toHaveLength(1)
    expect(entries.some((entry) => entry.message === 'candidate source: worthy topics read failed')).toBe(true)
  })

  it('博主帖游标翻页：按 nextCursor 逐页取到无 nextCursor，不重复不遗漏', async () => {
    const { database } = seeded()
    const { log } = fakeLog()
    const calls: Array<string | undefined> = []
    const port: PostCandidateSourceReadPort = {
      readWorthyTopics: async () => ({ state: 'empty', cause: 'no-worthy' }),
      readBloggerPosts: async (query) => {
        calls.push(query?.cursor)
        if (query?.cursor === undefined) {
          return bloggerAvailable([bloggerPost], 'cursor-2')
        }
        if (query.cursor === 'cursor-2') {
          return bloggerAvailable([{ ...bloggerPost, id: 'p2', handle: 'Another', url: 'https://x.com/Another/status/p2' }])
        }
        throw new Error('unexpected cursor')
      },
      readNewsMaterials: async () => newsEmpty()
    }
    await runCandidateSourceSyncJob({ log }, { port, now: () => NOW })
    expect(calls).toEqual([undefined, 'cursor-2'])
    expect(candidateIds(database, 'view')).toHaveLength(2)
  })

  it('博主帖重复 nextCursor 立即停，不无限翻页', async () => {
    const { database } = seeded()
    const { log } = fakeLog()
    let calls = 0
    const port: PostCandidateSourceReadPort = {
      readWorthyTopics: async () => ({ state: 'empty', cause: 'no-worthy' }),
      readBloggerPosts: async () => { calls += 1; return bloggerAvailable([], 'same-cursor') },
      readNewsMaterials: async () => newsEmpty()
    }
    await runCandidateSourceSyncJob({ log }, { port, now: () => NOW })
    expect(calls).toBe(2)
    expect(countOf(database, 'we_media_candidate')).toBe(0)
  })

  it('新闻素材传 since=now-24h 并游标翻页；有 url 用 link 否则 text；sourceName 缺省回落 title', async () => {
    const { database } = seeded()
    const { log } = fakeLog()
    const calls: PostCandidateSourceNewsMaterialsQuery[] = []
    const port: PostCandidateSourceReadPort = {
      readWorthyTopics: async () => ({ state: 'empty', cause: 'no-worthy' }),
      readBloggerPosts: async () => ({ state: 'empty', cause: 'no-posts' }),
      readNewsMaterials: async (input = {}) => {
        calls.push(input)
        if (input.cursor === undefined) return { state: 'available', items: [newsItem, newsNoUrl], nextCursor: 'news-page-2' }
        if (input.cursor === 'news-page-2') {
          return { state: 'available', items: [{ ...newsItem, itemId: 'news-3', title: '另一条', text: '另一段原话', url: undefined }] }
        }
        throw new Error('unexpected cursor')
      }
    }
    await runCandidateSourceSyncJob({ log }, { port, now: () => NOW })
    expect(calls).toEqual([{ since: NEWS_SINCE }, { since: NEWS_SINCE, cursor: 'news-page-2' }])
    const byRef = (ref: string): Record<string, unknown> => database.prepare('select * from we_media_candidate where source_ref = ?').get(ref) as Record<string, unknown>
    expect(byRef('news-1')).toMatchObject({ pool: 'material', content_kind: 'link', title: '中文标题', text: '申猴判读原话', url: 'https://example.com/news/1', source_kind: 'news', source_label: '来源 A' })
    expect(byRef('news-2')).toMatchObject({ pool: 'material', content_kind: 'text', title: '无链接新闻', source_label: '无链接新闻' })
    expect(byRef('news-2').url).toBeNull()
    expect(byRef('news-2').source_published_at).toBeNull()
    expect(byRef('news-3')).toMatchObject({ content_kind: 'text', source_ref: 'news-3' })
  })

  it('调度：applyCandidateJobSchedules 挂上 5 分钟 interval 的 candidate-source-sync', () => {
    const scheduled: Array<{ id: string; trigger?: { kind: string; intervalMs?: number } }> = []
    applyCandidateJobSchedules({ setSchedule: (definition: unknown) => { scheduled.push(definition as never) } } as never)
    const sync = scheduled.find((entry) => entry.id === WE_MEDIA_CANDIDATE_SOURCE_SYNC_JOB)
    expect(sync?.trigger).toEqual({ kind: 'interval', intervalMs: CANDIDATE_SOURCE_SYNC_INTERVAL_MS, anchor: 'lastComplete' })
  })
})

describe('§13 新热点候选入池与后到解读补写', () => {
  it('新话题无 worthy/无解读即入池：事实行正文、排名/浏览真实读数、eventAt=首次抓到、同一幂等键', async () => {
    const { database, store, enqueued } = seeded()
    const { log } = fakeLog()
    await runCandidateSourceSyncJob({ log }, {
      port: portOf({ state: 'empty', cause: 'no-worthy' }, { state: 'empty', cause: 'no-posts' }, newsEmpty(), newHotAvailable([
        newHotItem,
        { ...newHotItem, slug: 'new-topic-no-views', topicTag: '#无读数', rank: 9, discussingCount: undefined, topicUrl: 'https://www.binance.com/square/topic/no-views', proof: { ...hotTopicProof, sourceUrl: 'https://www.coindesk.com/markets/no-views/' } }
      ])),
      now: () => NOW
    })
    const ids = candidateIds(database, 'material')
    expect(ids).toHaveLength(2)
    expect(enqueued.gate).toBe(2)
    const first = store.candidateDetail(ids.find((id) => idempotencyKeyOf(database, id) === 'hot-topic:new-topic')!)!
    expect(first).toMatchObject({
      status: 'pending_gate', pool: 'material', contentKind: 'link',
      title: '#新话题',
      text: '#新话题（币安广场热榜第 2 名 · 浏览 1,234,567）\n\n来源：CoinDesk · Bitcoin ETF inflows returned on Friday.',
      url: 'https://www.coindesk.com/markets/hot-topic/',
      sourceKind: 'analysis', sourceRef: 'square-hot-topic:new-topic', sourceLabel: '#新话题',
      eventAt: Date.parse('2026-12-24T02:30:00.000Z'),
      providerKind: 'agent', providerId: 'zodiac-monkey'
    })
    expect(first.decisions.map((entry) => entry.kind)).toEqual(['submit'])
    const second = store.candidateDetail(ids.find((id) => idempotencyKeyOf(database, id) === 'hot-topic:new-topic-no-views')!)!
    expect(second.text).toBe('#无读数（币安广场热榜第 9 名）\n\n来源：CoinDesk · Bitcoin ETF inflows returned on Friday.')
    expect(second.text).not.toContain('· 浏览')
  })

  it('同 slug 二轮/断档后回榜不重复入池、不重写 decision、不重复入队', async () => {
    const { database, enqueued } = seeded()
    const { log } = fakeLog()
    const port = portOf({ state: 'empty', cause: 'no-worthy' }, { state: 'empty', cause: 'no-posts' }, newsEmpty(), newHotAvailable())
    await runCandidateSourceSyncJob({ log }, { port, now: () => NOW })
    const candidates = countOf(database, 'we_media_candidate')
    const decisions = countOf(database, 'we_media_candidate_decision')
    expect(candidates).toBe(1)
    expect(enqueued.gate).toBe(1)
    await runCandidateSourceSyncJob({ log }, { port, now: () => NOW + 1_000 })
    await runCandidateSourceSyncJob({ log }, {
      port: portOf({ state: 'empty', cause: 'no-worthy' }, { state: 'empty', cause: 'no-posts' }, newsEmpty(), newHotEmpty()),
      now: () => NOW + 2_000
    })
    await runCandidateSourceSyncJob({ log }, { port, now: () => NOW + 3_000 })
    expect(countOf(database, 'we_media_candidate')).toBe(candidates)
    expect(countOf(database, 'we_media_candidate_decision')).toBe(decisions)
    expect(enqueued.gate).toBe(1)
  })

  it('worthy 解读后到：同一条候选补写事实行+解读+发帖理由，不新增、不写 decision、不重复入队', async () => {
    const { database, store, enqueued } = seeded()
    const { log } = fakeLog()
    await runCandidateSourceSyncJob({ log }, {
      port: portOf({ state: 'empty', cause: 'no-worthy' }, { state: 'empty', cause: 'no-posts' }, newsEmpty(), newHotAvailable()),
      now: () => NOW
    })
    const id = candidateIds(database, 'material')[0]!
    const before = rowOf(database, id)
    const decisions = decisionCountOf(database, id)
    expect(enqueued.gate).toBe(1)
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(
        worthyAvailable([{ ...worthyItem, slug: 'new-topic', topicTag: '#新话题', topicUrl: newHotItem.topicUrl, rank: 2, discussingCount: 1234567 }]),
        { state: 'empty', cause: 'no-posts' },
        newsEmpty(),
        newHotEmpty()
      ),
      now: () => NOW + 60_000
    })
    expect(candidateIds(database, 'material')).toEqual([id])
    const after = store.candidateDetail(id)!
    expect(after).toMatchObject({
      status: 'pending_gate', title: '#新话题', url: hotTopicProof.sourceUrl,
      text: '#新话题（币安广场热榜第 2 名 · 浏览 1,234,567）\n\n来源：CoinDesk · Bitcoin ETF inflows returned on Friday.\n\n热点解读正文\n\n值得发帖：影响价格交易',
      eventAt: Date.parse(newHotItem.firstCapturedAt)
    })
    expect(rowOf(database, id).idempotency_key).toBe('hot-topic:new-topic')
    expect(rowOf(database, id).content_hash).not.toBe(before.content_hash)
    expect(decisionCountOf(database, id)).toBe(decisions)
    expect(enqueued.gate).toBe(1)
  })

  it('gate_failed（判定未成）候选 worthy 到达时同条补写，不改状态/decision/不重复入队', async () => {
    const { database, store, enqueued } = seeded()
    const { log } = fakeLog()
    await runCandidateSourceSyncJob({ log }, {
      port: portOf({ state: 'empty', cause: 'no-worthy' }, { state: 'empty', cause: 'no-posts' }, newsEmpty(), newHotAvailable()),
      now: () => NOW
    })
    const id = candidateIds(database, 'material')[0]!
    const claimed = store.claimNextPendingGate('sess-gf')
    expect(claimed?.candidate.id).toBe(id)
    expect(store.decideCandidate({
      candidateId: id, sessionId: 'sess-gf', outcome: 'failed', canWrite: 'writable', validityKind: 'none', reason: '图片读不到'
    })).toEqual({ ok: true, status: 'gate_failed' })
    const decisions = decisionCountOf(database, id)
    expect(enqueued.gate).toBe(1)
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(
        worthyAvailable([{ ...worthyItem, slug: 'new-topic', topicTag: '#新话题', topicUrl: newHotItem.topicUrl, rank: 2, discussingCount: 1234567 }]),
        { state: 'empty', cause: 'no-posts' }, newsEmpty(), newHotEmpty()
      ),
      now: () => NOW + 60_000
    })
    expect(candidateIds(database, 'material')).toEqual([id])
    expect(store.candidateDetail(id)).toMatchObject({
      status: 'gate_failed',
      text: '#新话题（币安广场热榜第 2 名 · 浏览 1,234,567）\n\n来源：CoinDesk · Bitcoin ETF inflows returned on Friday.\n\n热点解读正文\n\n值得发帖：影响价格交易'
    })
    expect(decisionCountOf(database, id)).toBe(decisions)
    expect(enqueued.gate).toBe(1)
  })

  it('§9.61.4 rejected 热点回榜/补写不复活：保持 rejected、旧文本不变、不重复入队/不新建第二条', async () => {
    const { database, store, enqueued } = seeded()
    const { log } = fakeLog()
    await runCandidateSourceSyncJob({ log }, {
      port: portOf({ state: 'empty', cause: 'no-worthy' }, { state: 'empty', cause: 'no-posts' }, newsEmpty(), newHotAvailable()),
      now: () => NOW
    })
    const id = candidateIds(database, 'material')[0]!
    const textBefore = rowOf(database, id).text
    const claimed = store.claimNextPendingGate('sess-r1')
    expect(claimed?.candidate.id).toBe(id)
    expect(store.decideCandidate({
      candidateId: id, sessionId: 'sess-r1', outcome: 'reject', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'unwritable', validityKind: 'none', reason: '先不写'
    })).toEqual({ ok: true, status: 'rejected' })
    expect(enqueued.gate).toBe(1)
    const decisions = decisionCountOf(database, id)
    const worthy = worthyAvailable([{
      ...worthyItem, slug: 'new-topic', topicTag: '#新话题', topicUrl: newHotItem.topicUrl,
      rank: 2, discussingCount: 1234567
    }])
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(worthy, { state: 'empty', cause: 'no-posts' }, newsEmpty(), newHotEmpty()),
      now: () => NOW + 60_000
    })
    expect(candidateIds(database, 'material')).toEqual([id])
    expect(store.candidateDetail(id)).toMatchObject({ status: 'rejected', text: textBefore })
    expect(decisionCountOf(database, id)).toBe(decisions)
    expect(enqueued.gate).toBe(1)
  })

  it('picked/used/discarded/expired 一律不补写、不新建', async () => {
    const terminalStates = ['picked', 'used', 'discarded', 'expired'] as const
    const { database, enqueued } = seeded()
    const { log } = fakeLog()
    const items = terminalStates.map((state, index): PostCandidateSourceNewHotTopicItem => ({
      slug: `terminal-${state}`, topicTag: `#终态-${state}`, topicUrl: `https://www.binance.com/square/topic/terminal-${state}`,
      rank: index + 1, discussingCount: 100 + index, firstCapturedAt: '2026-12-24T02:30:00.000Z',
      proof: { ...hotTopicProof, sourceUrl: `https://www.coindesk.com/markets/terminal-${state}/` }
    }))
    await runCandidateSourceSyncJob({ log }, {
      port: portOf({ state: 'empty', cause: 'no-worthy' }, { state: 'empty', cause: 'no-posts' }, newsEmpty(), newHotAvailable(items)),
      now: () => NOW
    })
    const ids = new Map<string, string>()
    for (const state of terminalStates) {
      const id = candidateIds(database, 'material').find((candidateId) => idempotencyKeyOf(database, candidateId) === `hot-topic:terminal-${state}`)!
      ids.set(state, id)
      database.prepare('update we_media_candidate set status = ?, picked_post_id = ? where id = ?')
        .run(state, state === 'picked' ? 'post-1' : null, id)
    }
    const before = new Map([...ids.entries()].map(([state, id]) => [state, { text: rowOf(database, id).text, updatedAt: rowOf(database, id).updated_at, decisions: decisionCountOf(database, id) }]))
    const worthyItems = terminalStates.map((state, index): PostCandidateSourceWorthyItem => ({
      ...worthyItem, slug: `terminal-${state}`, topicTag: `#终态-${state}`, topicUrl: `https://www.binance.com/square/topic/terminal-${state}`, rank: index + 1,
      interpretation: '迟到的解读', postReason: '迟到的发帖理由', interpretedAt: '2026-12-24T03:00:00.000Z'
    }))
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(worthyAvailable(worthyItems), { state: 'empty', cause: 'no-posts' }, newsEmpty(), newHotEmpty()),
      now: () => NOW + 60_000
    })
    expect(countOf(database, 'we_media_candidate')).toBe(terminalStates.length)
    expect(enqueued.gate).toBe(terminalStates.length)
    for (const state of terminalStates) {
      const id = ids.get(state)!
      const row = rowOf(database, id)
      expect(row.status).toBe(state)
      expect(row.text).toBe(before.get(state)!.text)
      expect(row.updated_at).toBe(before.get(state)!.updatedAt)
      expect(decisionCountOf(database, id)).toBe(before.get(state)!.decisions)
    }
  })

  it('老 worthy 无账本行仍走原 submitCandidate 入池', async () => {
    const { database, store, enqueued } = seeded()
    const { log } = fakeLog()
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(worthyAvailable(), { state: 'empty', cause: 'no-posts' }, newsEmpty(), newHotEmpty()),
      now: () => NOW
    })
    const ids = candidateIds(database, 'material')
    expect(ids).toHaveLength(1)
    expect(store.candidateDetail(ids[0]!)).toMatchObject({
      status: 'pending_gate', text: worthyText,
      sourceRef: 'square-hot-topic:topic-a'
    })
    expect(enqueued.gate).toBe(1)
  })

  it('worthy proven 但 eligible=0（掉榜/超24h/旧已推）且无既有候选：不 submit 新候选；有既有旧候选仍正常补写', async () => {
    const { database, store, enqueued } = seeded()
    const { log, entries } = fakeLog()
    const ineligible = { ...worthyItem, slug: 'ineligible-topic', topicTag: '#不合格热点', proofEligible: false }
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(worthyAvailable([ineligible as PostCandidateSourceWorthyItem]), { state: 'empty', cause: 'no-posts' }, newsEmpty(), newHotEmpty()),
      now: () => NOW
    })
    expect(countOf(database, 'we_media_candidate')).toBe(0)
    expect(enqueued.gate).toBe(0)
    expect(entries.some(entry => entry.level === 'info' && entry.message.includes('not eligible'))).toBe(true)

    // 既有旧候选（pending_gate）忽略 eligible，仍补写证明+解读+理由，并更新 url。
    const submitted = store.submitCandidate({
      pool: 'material', contentKind: 'link',
      text: '#不合格热点（币安广场热榜第 1 名 · 浏览 100）', title: '#不合格热点',
      url: 'https://www.binance.com/square/topic/ineligible-topic',
      providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
      sourceKind: 'analysis', sourceRef: 'square-hot-topic:ineligible-topic',
      sourceLabel: '#不合格热点', idempotencyKey: 'hot-topic:ineligible-topic'
    })
    if (!submitted.ok) throw new Error(submitted.detail)
    const existing = submitted.candidate.id
    const before = rowOf(database, existing)
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(worthyAvailable([ineligible as PostCandidateSourceWorthyItem]), { state: 'empty', cause: 'no-posts' }, newsEmpty(), newHotEmpty()),
      now: () => NOW + 1_000
    })
    expect(countOf(database, 'we_media_candidate')).toBe(1)
    const after = store.candidateDetail(existing)!
    expect(after.text).toBe([
      '#不合格热点（币安广场热榜第 1 名 · 浏览 100）',
      '',
      '来源：CoinDesk · Bitcoin ETF inflows returned on Friday.',
      '',
      '热点解读正文',
      '',
      '值得发帖：影响价格交易'
    ].join('\n'))
    expect(after.url).toBe(hotTopicProof.sourceUrl)
    expect(rowOf(database, existing).content_hash).not.toBe(before.content_hash)
  })

  it('新热点读口 unavailable/抛错/未接线：记 warn 不写候选（读不到不当空）', async () => {
    const { database } = seeded()
    const { log, entries } = fakeLog()
    await runCandidateSourceSyncJob({ log }, {
      port: portOf({ state: 'empty', cause: 'no-worthy' }, { state: 'empty', cause: 'no-posts' }, newsEmpty(), { state: 'unavailable', reason: 'ledger-offline' }),
      now: () => NOW
    })
    expect(countOf(database, 'we_media_candidate')).toBe(0)
    expect(entries.some((entry) => entry.level === 'warn' && entry.message.includes('new hot topics unavailable'))).toBe(true)

    const queries: Array<PostCandidateSourceNewHotTopicsQuery | undefined> = []
    const throwingPort: PostCandidateSourceReadPort = {
      readWorthyTopics: async () => ({ state: 'empty', cause: 'no-worthy' }),
      readBloggerPosts: async () => ({ state: 'empty', cause: 'no-posts' }),
      readNewsMaterials: async () => newsEmpty(),
      readNewHotTopics: async (input) => { queries.push(input); throw new Error('ledger-down') }
    }
    await runCandidateSourceSyncJob({ log }, { port: throwingPort, now: () => NOW })
    expect(queries).toEqual([{ since: new Date(NOW - CANDIDATE_NEWS_WINDOW_MS).toISOString(), limit: 50 }])
    expect(countOf(database, 'we_media_candidate')).toBe(0)
    expect(entries.some((entry) => entry.level === 'warn' && entry.message.includes('new hot topics read failed'))).toBe(true)

    const unwiredPort = {
      readWorthyTopics: async () => ({ state: 'empty', cause: 'no-worthy' }),
      readBloggerPosts: async () => ({ state: 'empty', cause: 'no-posts' }),
      readNewsMaterials: async () => newsEmpty()
    } as unknown as PostCandidateSourceReadPort
    await runCandidateSourceSyncJob({ log }, { port: unwiredPort, now: () => NOW })
    expect(countOf(database, 'we_media_candidate')).toBe(0)
    expect(entries.some((entry) => entry.level === 'warn' && entry.message.includes('new hot topics unavailable'))).toBe(true)
  })
})
