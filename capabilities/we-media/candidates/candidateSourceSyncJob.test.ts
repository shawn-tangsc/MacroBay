import { DatabaseSync } from 'node:sqlite'

import { capabilityAgentRoles } from '@capabilities/generated/capabilityAgentRoles'
import { afterEach, describe, expect, it } from 'vitest'

import { CANDIDATE_SOURCE_SYNC_INTERVAL_MS, WE_MEDIA_CANDIDATE_SOURCE_SYNC_JOB } from '../contracts/candidateJobIds'
import {
  registerPostCandidateSourceReadPort,
  type PostCandidateSourceBloggerFeed,
  type PostCandidateSourceBloggerPost,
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
    enqueuePick: async () => undefined,
    hasInFlightGate: () => store.inFlightGateId() !== undefined,
    hasPendingGate: () => store.hasPendingGate(),
    claimNextGate: (sessionId) => store.claimNextPendingGate(sessionId),
    failGate: (failure) => store.failGateCandidate(failure),
    sweepGateTimeouts: (timeoutMs) => store.sweepTimedOutGates(timeoutMs),
    expireCandidates: () => store.expireCandidates().expired,
    issuePickPass: (trigger) => store.issuePickPass(trigger),
    pickableCounts: () => store.pickableCounts(),
    pickableMainCounts: () => store.pickableMainCounts(),
    activePickPass: () => store.activePickPass(),
    invalidatePickPass: (pass) => store.invalidatePickPass(pass)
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

const worthyItem: PostCandidateSourceWorthyItem = {
  slug: 'topic-a', topicTag: '热点 A', topicUrl: 'https://www.binance.com/square/topic/a', rank: 1,
  discussingCount: 100, importance: 3, eventKind: 'listing',
  interpretation: '热点解读正文', postReason: '值得发帖：影响价格交易', interpretedAt: '2026-12-24T00:00:00.000Z'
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

const worthyAvailable = (items: readonly PostCandidateSourceWorthyItem[] = [worthyItem], stale = false): PostCandidateSourceWorthyView => ({
  state: 'available', capturedAt: '2026-12-24T02:00:00.000Z', stale, items
})
const bloggerAvailable = (items: readonly PostCandidateSourceBloggerPost[] = [bloggerPost], nextCursor?: string): PostCandidateSourceBloggerFeed => ({
  state: 'available', asOf: '2026-12-24T02:00:00.000Z', generatedAt: '2026-12-24T02:00:00.000Z', items,
  ...(nextCursor === undefined ? {} : { nextCursor })
})

type Asyncish<T> = T | (() => Promise<T>)

function portOf(
  worthy: Asyncish<PostCandidateSourceWorthyView>,
  blogger: Asyncish<PostCandidateSourceBloggerFeed>,
  news: Asyncish<PostCandidateSourceNewsMaterialsView> | null = newsEmpty()
): PostCandidateSourceReadPort {
  const base = {
    readWorthyTopics: async () => (typeof worthy === 'function' ? worthy() : worthy),
    readBloggerPosts: async () => (typeof blogger === 'function' ? blogger() : blogger)
  }
  if (news === null) return base as unknown as PostCandidateSourceReadPort
  return {
    ...base,
    readNewsMaterials: async () => (typeof news === 'function' ? news() : news)
  }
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
      text: '热点解读正文\n\n值得发帖：影响价格交易', title: '热点 A',
      url: 'https://www.binance.com/square/topic/a',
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
    expect((database.prepare('select text from we_media_candidate where id = ?').get(worthy) as { text: string }).text)
      .toContain('热点解读正文')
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
