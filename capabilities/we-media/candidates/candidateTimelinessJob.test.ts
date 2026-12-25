import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { createPublishBoardStore } from '../store/publishBoardStore'
import type { CandidateJobPort } from './candidateJobPorts'
import { setCandidateJobPort, setCandidateTimelinessScheduleSync } from './candidateJobPorts'
import {
  candidateTimelinessWakeKeyOf,
  candidateTimelinessWakeTextOf,
  runCandidateTimelinessJob
} from './candidateTimelinessJob'

const NOW = 70_000_000_000
const SCORE = { audience: 4, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 } as const

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(database, () => state.now)
  const port: CandidateJobPort = {
    enqueueGate: async () => undefined,
    hasInFlightGate: () => store.inFlightGateId() !== undefined,
    hasPendingGate: () => store.hasPendingGate(),
    claimNextGate: (sessionId) => store.claimNextPendingGate(sessionId),
    failGate: (failure) => store.failGateCandidate(failure),
    sweepGateTimeouts: (timeoutMs) => store.sweepTimedOutGates(timeoutMs),
    expireCandidates: () => store.expireCandidates().expired,
    pendingScoreCandidates: (limit, maxChars) => store.pendingScoreCandidates(limit, maxChars),
    hasUnscoredCandidates: () => store.hasUnscoredCandidates(),
    activeScoreBatch: () => store.activeScoreBatch(),
    createScoreBatch: (value) => store.createScoreBatch(value),
    discardScoreBatch: (batchId) => store.discardScoreBatch(batchId),
    pendingTimelinessCandidates: (limit, maxChars) => store.pendingTimelinessCandidates(limit, maxChars),
    hasPendingTimelinessCandidates: () => store.hasPendingTimelinessCandidates(),
    activeTimelinessBatch: () => store.activeTimelinessBatch(),
    createTimelinessBatch: (value) => store.createTimelinessBatch(value),
    discardTimelinessBatch: (batchId) => store.discardTimelinessBatch(batchId)
  }
  setCandidateJobPort(port)
  return { database, store, state, port }
}

function pooled(store: ReturnType<typeof createPublishBoardStore>, state: { now: number }, key: string): string {
  state.now += 1_000
  const submitted = store.submitCandidate({
    pool: 'material', contentKind: 'text', text: `候选 ${key}`,
    providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
    sourceKind: 'analysis', sourceRef: `topic:${key}`, sourceLabel: key, idempotencyKey: `key-${key}`
  })
  if (!submitted.ok) throw new Error(submitted.detail)
  const id = submitted.candidate.id
  store.claimNextPendingGate(`sess-${key}`)
  expect(store.decideCandidate({
    candidateId: id, sessionId: `sess-${key}`, outcome: 'accept', canWrite: 'writable', validityKind: 'none', score: SCORE
  })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted' })
  return id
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

const syncs: boolean[] = []
afterEach(() => {
  setCandidateJobPort(undefined)
  setCandidateTimelinessScheduleSync(undefined)
  syncs.length = 0
})

describe('§9.17 一次性时效复评作业', () => {
  it('无待复评：不建批、removeSchedule（false），不叫醒', async () => {
    seeded()
    setCandidateTimelinessScheduleSync((hasPending) => { syncs.push(hasPending) })
    const log = fakeLog()
    let wakes = 0
    await runCandidateTimelinessJob(log, { wake: async () => { wakes += 1; return { ok: true, code: 'started', attempts: 1 } as never } })
    expect(wakes).toBe(0)
    expect(syncs).toEqual([false])
    expect(log.entries.some((entry) => entry.message.includes('nothing pending'))).toBe(true)
  })

  it('有待复评：建批（最多 5 条/最老先）、唤醒文案含 3h/未来预期/炒冷饭与批次 id、remaining 决定调度', async () => {
    const { store, state } = seeded()
    const ids = ['old', 'mid', 'new'].map((key) => pooled(store, state, key))
    setCandidateTimelinessScheduleSync((hasPending) => { syncs.push(hasPending) })
    const log = fakeLog()
    const wakes: Array<Record<string, unknown>> = []
    await runCandidateTimelinessJob(log, {
      wake: async (request) => { wakes.push(request as unknown as Record<string, unknown>); return { ok: true, code: 'started', attempts: 1 } as never }
    })
    expect(wakes).toHaveLength(1)
    expect(wakes[0]!.idempotencyKey).toMatch(/^we-media\.candidate-timeliness-review:timeliness-/)
    const text = String(wakes[0]!.text)
    expect(text).toContain('3 小时')
    expect(text).toContain('未来预期')
    expect(text).toContain('炒冷饭')
    expect(text).toContain('review_post_candidate_timeliness')
    expect(text).toContain(ids[0]!)
    const batch = store.activeTimelinessBatch()
    expect(batch?.items.map((item) => item.candidateId)).toEqual(ids)
    expect(candidateTimelinessWakeKeyOf(batch!.batchId)).toContain(batch!.batchId)
    expect(candidateTimelinessWakeTextOf(batch!.batchId, store.pendingTimelinessCandidates(), NOW)).toContain(batch!.batchId)
    // 还有待复评 → 保持调度。
    expect(syncs.at(-1)).toBe(true)
  })

  it('已有未用批次 → no-op 不重复叫醒；唤醒失败 → 作废批次并保留调度', async () => {
    const { store, state } = seeded()
    pooled(store, state, 'one')
    setCandidateTimelinessScheduleSync((hasPending) => { syncs.push(hasPending) })
    const log = fakeLog()
    let wakes = 0
    await runCandidateTimelinessJob(log, { wake: async () => { wakes += 1; return { ok: false, code: 'bot-busy', attempts: 1 } as never } })
    expect(wakes).toBe(1)
    expect(store.activeTimelinessBatch()).toBeUndefined()
    expect(syncs.at(-1)).toBe(true)
    expect(log.entries.some((entry) => entry.message.includes('wake failed'))).toBe(true)
  })
})
