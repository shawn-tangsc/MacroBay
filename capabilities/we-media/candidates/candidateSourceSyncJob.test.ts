import { DatabaseSync } from 'node:sqlite'

import { capabilityAgentRoles } from '@capabilities/generated/capabilityAgentRoles'
import { afterEach, describe, expect, it } from 'vitest'

import { CANDIDATE_SOURCE_SYNC_INTERVAL_MS, WE_MEDIA_CANDIDATE_SOURCE_SYNC_JOB } from '../contracts/candidateJobIds'
import {
  registerPostCandidateSourceReadPort,
  type PostCandidateSourceBloggerFeed,
  type PostCandidateSourceBloggerPost,
  type PostCandidateSourceReadPort,
  type PostCandidateSourceWorthyItem,
  type PostCandidateSourceWorthyView
} from '../contracts/candidateSourcePort'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { applyCandidateJobSchedules } from './candidateJobSchedule'
import { setCandidateJobPort, type CandidateJobPort } from './candidateJobPorts'
import { runCandidateSourceSyncJob } from './candidateSourceSyncJob'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'
import { handleSubmitPostCandidate } from './toolHandlers'

const NOW = 100_000_000_000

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
    pickableCounts: () => store.pickableCounts()
  }
  setCandidateToolPort(createCandidateToolPort(store))
  setCandidateJobPort(jobPort)
  return { database, store, enqueued }
}

function candidateIds(database: DatabaseSync, pool: 'material' | 'view'): string[] {
  return (database.prepare('select id from we_media_candidate where pool = ? order by id').all(pool) as unknown as Array<{ id: string }>).map((row) => row.id)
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
  interpretation: '热点解读正文', postReason: '值得发帖', interpretedAt: '2026-12-24T00:00:00.000Z'
}
const bloggerPost: PostCandidateSourceBloggerPost = {
  id: 'p1', handle: 'Cobie', postedAt: '2026-12-24T01:00:00.000Z',
  url: 'https://x.com/Cobie/status/p1', text: '博主观点正文', textState: 'available' as const
}

const worthyAvailable = (items = [worthyItem], stale = false): PostCandidateSourceWorthyView => ({
  state: 'available', capturedAt: '2026-12-24T02:00:00.000Z', stale, items
})
const bloggerAvailable = (items = [bloggerPost]): PostCandidateSourceBloggerFeed => ({
  state: 'available', asOf: '2026-12-24T02:00:00.000Z', generatedAt: '2026-12-24T02:00:00.000Z', items
})

function portOf(
  worthy: PostCandidateSourceWorthyView | (() => Promise<PostCandidateSourceWorthyView>),
  blogger: PostCandidateSourceBloggerFeed | (() => Promise<PostCandidateSourceBloggerFeed>)
): PostCandidateSourceReadPort {
  return {
    readWorthyTopics: async () => (typeof worthy === 'function' ? worthy() : worthy),
    readBloggerPosts: async () => (typeof blogger === 'function' ? blogger() : blogger)
  }
}

afterEach(() => {
  setCandidateToolPort(undefined)
  setCandidateJobPort(undefined)
  registerPostCandidateSourceReadPort(undefined)
})

describe('申猴候选来源同步（we-media.candidate-source-sync）', () => {
  it('热点 worthy（available 非 stale）与博主帖都按 §9.6 映射入池 pending_gate，并各入队一次初读', async () => {
    const { database, store, enqueued } = seeded()
    const { log } = fakeLog()
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(worthyAvailable(), bloggerAvailable())
    })
    expect(enqueued.gate).toBe(2)
    const monkeyTitle = capabilityAgentRoles.find((role) => role.agentId === 'zodiac-monkey')?.title
    expect(monkeyTitle).toBeDefined()
    const worthy = candidateIds(database, 'material')
    expect(worthy).toHaveLength(1)
    expect(store.candidateDetail(worthy[0]!)).toMatchObject({
      status: 'pending_gate', pool: 'material', contentKind: 'text',
      text: '热点解读正文', title: '热点 A', url: 'https://www.binance.com/square/topic/a',
      sourceKind: 'analysis', sourceRef: 'square-hot-topic:topic-a', sourceLabel: '热点 A',
      providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: monkeyTitle
    })
    const view = candidateIds(database, 'view')
    expect(view).toHaveLength(1)
    expect(store.candidateDetail(view[0]!)).toMatchObject({
      status: 'pending_gate', pool: 'view', contentKind: 'text',
      text: '博主观点正文', url: 'https://x.com/Cobie/status/p1',
      sourceKind: 'external', sourceRef: 'x-post:p1', sourceLabel: '@Cobie',
      sourcePublishedAt: Date.parse('2026-12-24T01:00:00.000Z'),
      providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: monkeyTitle
    })
  })

  it('同一幂等键重复 tick：不重复入池、不重写 decision、不重复入队初读', async () => {
    const { database, store, enqueued } = seeded()
    const { log } = fakeLog()
    const port = portOf(worthyAvailable(), bloggerAvailable())
    await runCandidateSourceSyncJob({ log }, { port })
    const candidates = Number((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n)
    const decisions = Number((database.prepare('select count(*) as n from we_media_candidate_decision').get() as { n: number }).n)
    expect(candidates).toBe(2)
    expect(enqueued.gate).toBe(2)
    await runCandidateSourceSyncJob({ log }, { port })
    expect(Number((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n)).toBe(candidates)
    expect(Number((database.prepare('select count(*) as n from we_media_candidate_decision').get() as { n: number }).n)).toBe(decisions)
    expect(enqueued.gate).toBe(2)
    expect(candidateIds(database, 'material')).toHaveLength(1)
    expect(candidateIds(database, 'view')).toHaveLength(1)
  })

  it('worthy stale 跳过、empty 无动作；博主帖 empty 无动作', async () => {
    const { database } = seeded()
    const { log, entries } = fakeLog()
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(worthyAvailable([worthyItem], true), { state: 'empty', cause: 'no-posts' })
    })
    expect(Number((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n)).toBe(0)
    expect(entries.some((entry) => entry.message.includes('stale'))).toBe(true)
    await runCandidateSourceSyncJob({ log }, {
      port: portOf({ state: 'empty', cause: 'no-worthy' }, { state: 'empty', cause: 'no-whitelist' })
    })
    expect(Number((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n)).toBe(0)
  })

  it('worthy 缺 interpretedAt/interpretation 跳过；博主帖 unreadable/空正文跳过；其余照常入池', async () => {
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
        ])
      )
    })
    expect(candidateIds(database, 'material')).toHaveLength(1)
    expect(candidateIds(database, 'view')).toHaveLength(1)
    expect(enqueued.gate).toBe(2)
  })

  it('读口 unavailable 记 warn 不写（读不到不是空）；另一读口可用仍照常入池', async () => {
    const { database, enqueued } = seeded()
    const { log, entries } = fakeLog()
    await runCandidateSourceSyncJob({ log }, {
      port: portOf({ state: 'unavailable', reason: 'store-offline' }, bloggerAvailable())
    })
    expect(candidateIds(database, 'material')).toHaveLength(0)
    expect(candidateIds(database, 'view')).toHaveLength(1)
    expect(enqueued.gate).toBe(1)
    expect(entries.some((entry) => entry.level === 'warn' && entry.message.includes('worthy topics unavailable'))).toBe(true)
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(worthyAvailable([]), { state: 'unavailable', reason: 'x-bloggers-off' })
    })
    expect(candidateIds(database, 'material')).toHaveLength(0)
    expect(candidateIds(database, 'view')).toHaveLength(1)
    expect(entries.some((entry) => entry.level === 'warn' && entry.message.includes('blogger posts unavailable'))).toBe(true)
  })

  it('读口未接线 → unavailable 处理并记 warn，不写任何候选', async () => {
    const { database } = seeded()
    const { log, entries } = fakeLog()
    await runCandidateSourceSyncJob({ log })
    expect(Number((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n)).toBe(0)
    expect(entries.some((entry) => entry.level === 'warn' && entry.message === 'candidate source: port not wired')).toBe(true)
  })

  it('逐条失败只记日志不阻断其它条目', async () => {
    const { database, enqueued } = seeded()
    const { log, entries } = fakeLog()
    const submit = async (candidate: Record<string, unknown>): Promise<unknown> => {
      if (candidate.sourceRef === 'square-hot-topic:topic-a') throw new Error('boom')
      return handleSubmitPostCandidate(candidate)
    }
    await runCandidateSourceSyncJob({ log }, {
      port: portOf(
        worthyAvailable([worthyItem, { ...worthyItem, slug: 'topic-b', topicTag: '热点 B' }]),
        bloggerAvailable()
      ),
      submit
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
      port: portOf(
        async () => { throw new Error('worthy-down') },
        bloggerAvailable()
      )
    })
    expect(candidateIds(database, 'view')).toHaveLength(1)
    expect(entries.some((entry) => entry.message === 'candidate source: worthy topics read failed')).toBe(true)
  })

  it('调度：applyCandidateJobSchedules 挂上 5 分钟 interval 的 candidate-source-sync', () => {
    const scheduled: Array<{ id: string; trigger?: { kind: string; intervalMs?: number } }> = []
    applyCandidateJobSchedules({ setSchedule: (definition: unknown) => { scheduled.push(definition as never) } } as never)
    const sync = scheduled.find((entry) => entry.id === WE_MEDIA_CANDIDATE_SOURCE_SYNC_JOB)
    expect(sync?.trigger).toEqual({ kind: 'interval', intervalMs: CANDIDATE_SOURCE_SYNC_INTERVAL_MS, anchor: 'lastComplete' })
  })
})
