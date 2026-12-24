import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import {
  registerPostCandidateSourceReadPort,
  type PostCandidateSourceBloggerValueStates,
  type PostCandidateSourceReadPort
} from '../contracts/candidateSourcePort'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'
import { runCandidateSourceSyncJob } from './candidateSourceSyncJob'

const NOW = 100_000_000_000

function seeded() {
  const database = new DatabaseSync(':memory:')
  const store = createPublishBoardStore(database, () => NOW)
  setCandidateToolPort(createCandidateToolPort(store))
  return { database, store }
}

function seedCandidate(database: DatabaseSync, store: ReturnType<typeof createPublishBoardStore>, sourceRef: string, status: string): string {
  const submitted = store.submitCandidate({
    pool: 'view', contentKind: 'link', text: `正文 ${sourceRef}`, url: `https://x.com/x/status/${sourceRef}`,
    sourceKind: 'external', sourceRef, sourceLabel: '@x',
    providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
    idempotencyKey: `key-${sourceRef}`
  })
  if (!submitted.ok) throw new Error(submitted.detail)
  database.prepare('update we_media_candidate set status = ? where id = ?').run(status, submitted.candidate.id)
  return submitted.candidate.id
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

function portWithValues(valueReader: (refs: readonly string[]) => Promise<PostCandidateSourceBloggerValueStates>): PostCandidateSourceReadPort {
  return {
    readWorthyTopics: async () => ({ state: 'empty', cause: 'no-worthy' }),
    readBloggerPosts: async () => ({ state: 'empty', cause: 'no-posts' }),
    readNewsMaterials: async () => ({ state: 'empty', cause: 'no-judged' }),
    readBloggerPostValueStates: valueReader
  }
}

function rowOf(database: DatabaseSync, id: string): Record<string, unknown> {
  return database.prepare('select * from we_media_candidate where id = ?').get(id) as Record<string, unknown>
}

function decisionsOf(database: DatabaseSync, candidateId: string): Array<Record<string, unknown>> {
  return database.prepare('select * from we_media_candidate_decision where candidate_id = ? order by id').all(candidateId) as Array<Record<string, unknown>>
}

afterEach(() => {
  setCandidateToolPort(undefined)
  registerPostCandidateSourceReadPort(undefined)
})

describe('博主帖信息价值门槛：we-media 候选撤下（r55 §4.5）', () => {
  it('withdraws active x-post candidates whose value is drop/unjudged; keeps picked/used/expired/discarded, keep and unknown refs intact', async () => {
    const { database, store } = seeded()
    const pending = seedCandidate(database, store, 'x-post:pending', 'pending_gate')
    const gateFailed = seedCandidate(database, store, 'x-post:gatefailed', 'gate_failed')
    const pooled = seedCandidate(database, store, 'x-post:pooled', 'pooled')
    const keep = seedCandidate(database, store, 'x-post:keep', 'pending_gate')
    const unjudged = seedCandidate(database, store, 'x-post:unjudged', 'pooled')
    const missing = seedCandidate(database, store, 'x-post:missing', 'pending_gate')
    const picked = seedCandidate(database, store, 'x-post:picked', 'picked')
    const used = seedCandidate(database, store, 'x-post:used', 'used')
    const expired = seedCandidate(database, store, 'x-post:expired', 'expired')
    const discarded = seedCandidate(database, store, 'x-post:discarded', 'discarded')
    const hot = seedCandidate(database, store, 'square-hot-topic:hot', 'pooled')
    const { log, entries } = fakeLog()
    const seenRefs: string[][] = []
    await runCandidateSourceSyncJob({ log }, {
      port: portWithValues(async (refs) => {
        seenRefs.push([...refs])
        return {
          state: 'available',
          asOf: '2026-12-25T00:00:00.000Z',
          values: {
            'x-post:pending': 'drop', 'x-post:gatefailed': 'drop', 'x-post:pooled': 'drop',
            'x-post:unjudged': 'unjudged', 'x-post:keep': 'keep',
            'x-post:picked': 'drop', 'x-post:used': 'drop', 'x-post:expired': 'drop', 'x-post:discarded': 'drop',
            'square-hot-topic:hot': 'drop'
          }
        }
      }),
      now: () => NOW
    })
    // 只向读口要 active 的 x-post 候选；picked/used/expired/discarded 与热点不在询问范围。
    expect(seenRefs).toHaveLength(1)
    expect([...seenRefs[0]!].sort()).toEqual([
      'x-post:gatefailed', 'x-post:keep', 'x-post:missing', 'x-post:pending', 'x-post:pooled', 'x-post:unjudged'
    ])
    for (const id of [pending, gateFailed, pooled, unjudged]) {
      expect(rowOf(database, id)).toMatchObject({ status: 'discarded', status_reason: 'blogger-value-drop', status_by: 'system' })
      const discardDecision = decisionsOf(database, id).find((decision) => decision.kind === 'discard')
      expect(discardDecision).toMatchObject({
        kind: 'discard', to_status: 'discarded', outcome: 'discarded',
        reason: 'blogger-value-drop', decided_by_kind: 'system'
      })
    }
    expect(decisionsOf(database, pending).filter((d) => d.kind === 'discard')).toHaveLength(1)
    // keep、缺失 key 的未知 ref、非 x-post 候选，以及终态候选都不动。
    for (const id of [keep, missing, picked, used, expired, hot]) {
      expect(rowOf(database, id).status).not.toBe('discarded')
    }
    expect(rowOf(database, keep).status).toBe('pending_gate')
    expect(rowOf(database, missing).status).toBe('pending_gate')
    expect(rowOf(database, picked).status).toBe('picked')
    expect(rowOf(database, used).status).toBe('used')
    expect(rowOf(database, expired).status).toBe('expired')
    expect(rowOf(database, discarded).status).toBe('discarded')
    expect(rowOf(database, hot).status).toBe('pooled')
    expect(entries.some((entry) => entry.message === 'candidate source: blogger candidates withdrawn by value gate')).toBe(true)

    // 再跑一轮（值仍返回 drop）：已 discarded 的不会重复写决策，keep/unknown 仍不动。
    const decisionCount = decisionsOf(database, pending).length
    await runCandidateSourceSyncJob({ log }, {
      port: portWithValues(async (refs) => ({ state: 'available', asOf: '2026-12-25T00:00:00.000Z', values: Object.fromEntries(refs.map((ref) => [ref, 'drop'])) })),
      now: () => NOW + 1
    })
    expect(decisionsOf(database, pending)).toHaveLength(decisionCount)
    expect(rowOf(database, keep).status).toBe('discarded')
    expect(rowOf(database, picked).status).toBe('picked')
  })

  it('restores the original candidate (same id, original active status) when a value-withdrawn candidate later becomes keep; drop/unjudged stay withdrawn; idempotent', async () => {
    const { database, store } = seeded()
    const pending = seedCandidate(database, store, 'x-post:pending', 'pending_gate')
    const gateFailed = seedCandidate(database, store, 'x-post:gatefailed', 'gate_failed')
    const pooled = seedCandidate(database, store, 'x-post:pooled', 'pooled')
    const staysUnjudged = seedCandidate(database, store, 'x-post:unjudged', 'pooled')
    const staysDrop = seedCandidate(database, store, 'x-post:drop', 'pending_gate')
    const userDiscarded = seedCandidate(database, store, 'x-post:user-discarded', 'pending_gate')
    store.discardCandidate({ candidateId: userDiscarded, reason: 'user-picked-other' })
    const { log, entries } = fakeLog()
    const totalBefore = Number((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n)

    // 第一轮：picked? 全部按非 keep 撤下（unjudged/drop 都在此列；用户自己弃的不在价值撤下范围）。
    await runCandidateSourceSyncJob({ log }, {
      port: portWithValues(async () => ({
        state: 'available', asOf: '2026-12-25T00:00:00.000Z',
        values: {
          'x-post:pending': 'unjudged', 'x-post:gatefailed': 'drop', 'x-post:pooled': 'drop',
          'x-post:unjudged': 'unjudged', 'x-post:drop': 'drop', 'x-post:user-discarded': 'keep'
        }
      })),
      now: () => NOW
    })
    for (const id of [pending, gateFailed, pooled, staysUnjudged, staysDrop]) {
      expect(rowOf(database, id).status).toBe('discarded')
    }
    expect(rowOf(database, userDiscarded).status).toBe('discarded')

    // 第二轮：原来 unjudged 的 pending 变成 keep → 恢复原候选（同 id，pending_gate）；其余非 keep 仍撤下。
    await runCandidateSourceSyncJob({ log }, {
      port: portWithValues(async () => ({
        state: 'available', asOf: '2026-12-25T00:01:00.000Z',
        values: {
          'x-post:pending': 'keep', 'x-post:gatefailed': 'keep', 'x-post:pooled': 'keep',
          'x-post:unjudged': 'unjudged', 'x-post:drop': 'drop', 'x-post:user-discarded': 'keep'
        }
      })),
      now: () => NOW + 1
    })
    expect(rowOf(database, pending).status).toBe('pending_gate')
    expect(rowOf(database, pending).status_reason).toBeNull()
    const restoreDecision = decisionsOf(database, pending).find((d) => d.reason === 'blogger-value-keep')
    expect(restoreDecision).toMatchObject({
      kind: 'recheck', from_status: 'discarded', to_status: 'pending_gate',
      outcome: 'restored', decided_by_kind: 'system'
    })
    expect(rowOf(database, gateFailed).status).toBe('gate_failed')
    expect(rowOf(database, pooled).status).toBe('pooled')
    expect(decisionsOf(database, gateFailed).find((d) => d.reason === 'blogger-value-keep')).toMatchObject({ to_status: 'gate_failed' })
    expect(decisionsOf(database, pooled).find((d) => d.reason === 'blogger-value-keep')).toMatchObject({ to_status: 'pooled' })
    expect(rowOf(database, staysUnjudged).status).toBe('discarded')
    expect(rowOf(database, staysDrop).status).toBe('discarded')
    // 用户/别的原因 discarded 的不被价值恢复；候选总数不增（原 id 回池）。
    expect(rowOf(database, userDiscarded).status).toBe('discarded')
    expect(Number((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n)).toBe(totalBefore)
    expect(entries.some((entry) => entry.message === 'candidate source: blogger candidates restored by value keep')).toBe(true)

    // 第三轮：已恢复的不再重复恢复/写决策。
    const decisionCount = decisionsOf(database, pending).length
    await runCandidateSourceSyncJob({ log }, {
      port: portWithValues(async () => ({
        state: 'available', asOf: '2026-12-25T00:02:00.000Z',
        values: { 'x-post:pending': 'keep', 'x-post:gatefailed': 'keep', 'x-post:pooled': 'keep', 'x-post:unjudged': 'unjudged', 'x-post:drop': 'drop' }
      })),
      now: () => NOW + 2
    })
    expect(decisionsOf(database, pending)).toHaveLength(decisionCount)
    expect(rowOf(database, pending).status).toBe('pending_gate')
  })

  it('value reader unavailable or throwing does not withdraw anything and logs a warn (never treats it as all drop)', async () => {
    const { database, store } = seeded()
    const pending = seedCandidate(database, store, 'x-post:pending', 'pending_gate')
    const pooled = seedCandidate(database, store, 'x-post:pooled', 'pooled')
    const { log, entries } = fakeLog()
    await runCandidateSourceSyncJob({ log }, {
      port: portWithValues(async () => ({ state: 'unavailable', reason: 'blogger-value-store-unavailable' })),
      now: () => NOW
    })
    expect(rowOf(database, pending).status).toBe('pending_gate')
    expect(rowOf(database, pooled).status).toBe('pooled')
    expect(entries.some((entry) => entry.level === 'warn' && entry.message === 'candidate source: blogger value states unavailable')).toBe(true)

    const before = rowOf(database, pending).status
    await runCandidateSourceSyncJob({ log }, {
      port: portWithValues(async () => { throw new Error('value-db-offline') }),
      now: () => NOW + 1
    })
    expect(rowOf(database, pending).status).toBe(before)
    expect(entries.some((entry) => entry.level === 'warn' && entry.message === 'candidate source: blogger value states read failed')).toBe(true)
  })

  it('value reader not wired is treated as unavailable (warn, no withdraw)', async () => {
    const { database, store } = seeded()
    const pending = seedCandidate(database, store, 'x-post:pending', 'pending_gate')
    const { log, entries } = fakeLog()
    const port: PostCandidateSourceReadPort = {
      readWorthyTopics: async () => ({ state: 'empty', cause: 'no-worthy' }),
      readBloggerPosts: async () => ({ state: 'empty', cause: 'no-posts' }),
      readNewsMaterials: async () => ({ state: 'empty', cause: 'no-judged' })
    }
    await runCandidateSourceSyncJob({ log }, { port, now: () => NOW })
    expect(rowOf(database, pending).status).toBe('pending_gate')
    expect(entries.some((entry) => entry.level === 'warn' && entry.message === 'candidate source: blogger value states unavailable')).toBe(true)
  })
})
