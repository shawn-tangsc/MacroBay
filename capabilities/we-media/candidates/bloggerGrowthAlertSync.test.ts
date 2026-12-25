import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import type {
  PostCandidateSourceBloggerGrowthAlert,
  PostCandidateSourceReadPort
} from '../contracts/candidateSourcePort'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'
import { runCandidateSourceSyncJob } from './candidateSourceSyncJob'

const NOW = 100_000_000_000
const ISO = new Date(NOW).toISOString()

function seeded() {
  const database = new DatabaseSync(':memory:')
  const store = createPublishBoardStore(database, () => NOW)
  setCandidateToolPort(createCandidateToolPort(store))
  return { database, store }
}

function seedCandidate(store: ReturnType<typeof createPublishBoardStore>, postId: string): string {
  const submitted = store.submitCandidate({
    pool: 'view', contentKind: 'text', text: `博主帖 ${postId}`,
    providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
    sourceKind: 'published', sourceRef: `x-post:${postId}`, sourceLabel: 'X', idempotencyKey: `x-post:${postId}`
  })
  if (!submitted.ok) throw new Error(submitted.detail)
  return submitted.candidate.id
}

function alertOf(overrides: Partial<PostCandidateSourceBloggerGrowthAlert> = {}): PostCandidateSourceBloggerGrowthAlert {
  return {
    postKey: 'x-post:100', postId: '100', handle: 'EmberCN', url: 'https://x.com/EmberCN/status/100',
    postedAt: new Date(NOW - 80 * 60_000).toISOString(), speedPerHour: 3000, ageBand: '1-2h', thresholdPerHour: 3000,
    t0ObservedAt: new Date(NOW - 80 * 60_000).toISOString(), t1ObservedAt: new Date(NOW - 20 * 60_000).toISOString(),
    triggeredAt: new Date(NOW - 10 * 60_000).toISOString(),
    ...overrides
  }
}

function portOf(
  growth: PostCandidateSourceReadPort['readBloggerGrowthAlerts']
): PostCandidateSourceReadPort {
  return {
    readWorthyTopics: async () => ({ state: 'empty', cause: 'no-worthy' }),
    readBloggerPosts: async () => ({ state: 'empty', cause: 'no-posts' }),
    readNewsMaterials: async () => ({ state: 'empty', cause: 'no-judged' }),
    readNewHotTopics: async () => ({ state: 'empty', cause: 'no-new-topics' }),
    readBloggerPostValueStates: async (refs) => ({
      state: 'available',
      values: Object.fromEntries(refs.map((ref) => [ref, 'keep' as const])),
      asOf: ISO
    }),
    ...(growth === undefined ? {} : { readBloggerGrowthAlerts: growth })
  }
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

afterEach(() => {
  setCandidateToolPort(undefined)
})

describe('博主帖高增速提醒（巳蛇唤醒消费）', () => {
  it('已有候选且 6h 内：唤醒巳蛇一次并写账本；重复同步不再唤醒；不改候选/不新建/不自动生成', async () => {
    const { database, store } = seeded()
    const candidateId = seedCandidate(store, '100')
    const decisionsBefore = Number((database.prepare('select count(*) as n from we_media_candidate_decision').get() as { n: number }).n)
    const boardBefore = store.listBoardPosts().rows.length
    const wakes: Array<{ botName: string; text: string; idempotencyKey: string }> = []
    const wake = async (input: { botName: string; text: string; idempotencyKey: string }) => {
      wakes.push(input)
      return { ok: true as const, botId: 'snake-bot', attempts: 1 }
    }
    const readQueries: Array<{ channel: string; since?: string }> = []
    const port = portOf(async (input) => {
      readQueries.push(input as { channel: string; since?: string })
      return { state: 'available' as const, alerts: [alertOf()], asOf: ISO }
    })
    await runCandidateSourceSyncJob(fakeLog(), { port, wake: wake as never, now: () => NOW })
    const secondLogs = fakeLog()
    await runCandidateSourceSyncJob(secondLogs, { port, wake: wake as never, now: () => NOW })
    expect(readQueries.length).toBe(2)
    expect(readQueries[0]).toEqual({
      channel: 'we-media',
      since: new Date(NOW - 6 * 60 * 60 * 1000).toISOString()
    })
    // 已提醒过的旧 alert 第二轮不再产生过期/重复提醒日志。
    expect(secondLogs.entries.some((entry) => entry.message.includes('expired'))).toBe(false)

    expect(wakes).toHaveLength(1)
    expect(wakes[0]!.botName).toBe('巳蛇 · 新闻编辑部')
    expect(wakes[0]!.idempotencyKey).toBe('we-media.blogger-growth-alert:100')
    for (const token of ['@EmberCN', 'postId=100', `candidateId=${candidateId}`, 'pending_gate', '3000', '1-2h', '不会自动生成', '生成仍需用户手动触发']) {
      expect(wakes[0]!.text).toContain(token)
    }
    expect(store.hasBloggerGrowthAlert('x-post:100')).toBe(true)
    const ledger = database.prepare('select * from we_media_blogger_growth_alert').all() as Array<Record<string, unknown>>
    expect(ledger).toHaveLength(1)
    expect(ledger[0]).toMatchObject({ post_key: 'x-post:100', candidate_id: candidateId, speed_per_hour: 3000, alerted_at: NOW, created_at: NOW })
    // 候选状态/数量、decision、发帖库与价值读口都不被这次提醒改动；不调用 gate/submit 生成。
    expect(store.candidateDetail(candidateId)?.status).toBe('pending_gate')
    expect((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n).toBe(1)
    expect((database.prepare('select count(*) as n from we_media_candidate_decision').get() as { n: number }).n).toBe(decisionsBefore)
    expect(store.listBoardPosts().rows).toHaveLength(boardBefore)
  })

  it('唤醒失败不写账本、下一轮重试；成功后不再重复唤醒', async () => {
    const { store } = seeded()
    seedCandidate(store, '100')
    let attempt = 0
    const wakes: string[] = []
    const wake = async (input: { idempotencyKey: string }) => {
      attempt += 1
      wakes.push(input.idempotencyKey)
      return attempt === 1
        ? { ok: false as const, code: 'bot-not-found', attempts: 1 }
        : { ok: true as const, botId: 'snake-bot', attempts: 1 }
    }
    const port = portOf(async () => ({ state: 'available' as const, alerts: [alertOf()], asOf: ISO }))
    await runCandidateSourceSyncJob(fakeLog(), { port, wake: wake as never, now: () => NOW })
    expect(wakes).toHaveLength(1)
    expect(store.hasBloggerGrowthAlert('x-post:100')).toBe(false)
    await runCandidateSourceSyncJob(fakeLog(), { port, wake: wake as never, now: () => NOW })
    expect(wakes).toHaveLength(2)
    expect(store.hasBloggerGrowthAlert('x-post:100')).toBe(true)
    await runCandidateSourceSyncJob(fakeLog(), { port, wake: wake as never, now: () => NOW })
    expect(wakes).toHaveLength(2)
  })

  it('候选不存在不新建（下轮候选出现后再唤醒）；>6h 过期不唤醒；unavailable/抛错跳过', async () => {
    const { database, store } = seeded()
    const wakes: string[] = []
    const wake = async (input: { idempotencyKey: string }) => {
      wakes.push(input.idempotencyKey)
      return { ok: true as const, botId: 'snake-bot', attempts: 1 }
    }
    const available = portOf(async () => ({ state: 'available' as const, alerts: [alertOf()], asOf: ISO }))
    await runCandidateSourceSyncJob(fakeLog(), { port: available, wake: wake as never, now: () => NOW })
    expect(wakes).toHaveLength(0)
    expect(store.hasBloggerGrowthAlert('x-post:100')).toBe(false)
    expect((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n).toBe(0)
    // 下一轮候选同步补齐后，仍 6h 内 → 唤醒一次（不新建候选）。
    seedCandidate(store, '100')
    await runCandidateSourceSyncJob(fakeLog(), { port: available, wake: wake as never, now: () => NOW })
    expect(wakes).toEqual(['we-media.blogger-growth-alert:100'])
    expect((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n).toBe(1)

    // 过期（>6h）不唤醒、不写账本。
    const { store: store2 } = seeded()
    seedCandidate(store2, '200')
    const expired = alertOf({
      postKey: 'x-post:200', postId: '200',
      postedAt: new Date(NOW - 6 * 60 * 60_000 - 1_000).toISOString()
    })
    const wakes2: string[] = []
    const wake2 = async (input: { idempotencyKey: string }) => {
      wakes2.push(input.idempotencyKey)
      return { ok: true as const, botId: 'snake-bot', attempts: 1 }
    }
    await runCandidateSourceSyncJob(fakeLog(), {
      port: portOf(async () => ({ state: 'available' as const, alerts: [expired], asOf: ISO })), wake: wake2 as never, now: () => NOW
    })
    expect(wakes2).toHaveLength(0)
    expect(store2.hasBloggerGrowthAlert('x-post:200')).toBe(false)

    // unavailable 与抛错只记 warn 跳过。
    for (const growth of [
      async () => ({ state: 'unavailable' as const, reason: 'store-offline' }) as never,
      async () => { throw new Error('read failed') }
    ]) {
      const logs = fakeLog()
      await runCandidateSourceSyncJob(logs, { port: portOf(growth), wake: wake as never, now: () => NOW })
      expect(wakes).toHaveLength(1)
      expect(logs.entries.some((entry) => entry.level === 'warn' && entry.message.includes('blogger growth alerts'))).toBe(true)
    }
  })

  it('唤醒账本 7 天后定期清理；被清理的帖子不再阻止再次提醒', async () => {
    const { store } = seeded()
    const oldAt = NOW - 8 * 24 * 60 * 60_000
    expect(store.recordBloggerGrowthAlert({
      postKey: 'x-post:old', candidateId: 'cand-old', speedPerHour: 1, alertedAt: oldAt, createdAt: oldAt
    })).toBe(true)
    expect(store.hasBloggerGrowthAlert('x-post:old')).toBe(true)
    await runCandidateSourceSyncJob(fakeLog(), {
      port: portOf(async () => ({ state: 'available' as const, alerts: [], asOf: ISO })), now: () => NOW
    })
    expect(store.hasBloggerGrowthAlert('x-post:old')).toBe(false)
  })
})
