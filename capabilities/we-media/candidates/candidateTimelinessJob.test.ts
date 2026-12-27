import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { createPublishBoardStore } from '../store/publishBoardStore'
import type { CandidateJobPort } from './candidateJobPorts'
import { requestCandidateTimeliness, setCandidateJobPort } from './candidateJobPorts'
import { createCandidateToolPort } from './candidateToolPorts'
import {
  candidateTimelinessWakeKeyOf,
  candidateTimelinessWakeTextOf,
  runCandidateTimelinessJob
} from './candidateTimelinessJob'
import { runCandidateExpiryJob } from './candidateExpiryJob'

const NOW = 70_000_000_000
const SCORE = { money: 2, figure: 2, drama: 2, timing: 3, evidence: 2, audience: 2 } as const

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(database, () => state.now)
  const enqueued = { score: 0, timeliness: 0 }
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
    enqueueScore: async () => { enqueued.score += 1 },
    pendingTimelinessCandidates: (limit, maxChars) => store.pendingTimelinessCandidates(limit, maxChars),
    hasPendingTimelinessCandidates: () => store.hasPendingTimelinessCandidates(),
    activeTimelinessBatch: () => store.activeTimelinessBatch(),
    createTimelinessBatch: (value) => store.createTimelinessBatch(value),
    discardTimelinessBatch: (batchId) => store.discardTimelinessBatch(batchId),
    enqueueTimeliness: async () => { enqueued.timeliness += 1 }
  }
  setCandidateJobPort(port)
  return { database, store, state, port, enqueued }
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
  })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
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

afterEach(() => {
  setCandidateJobPort(undefined)
})

describe('§9.17 一次性时效复评作业', () => {
  it('无待复评：不建批、不叫醒，日志 remaining=0', async () => {
    seeded()
    const log = fakeLog()
    let wakes = 0
    await runCandidateTimelinessJob(log, { wake: async () => { wakes += 1; return { ok: true, code: 'started', attempts: 1 } as never } })
    expect(wakes).toBe(0)
    expect(log.entries.some((entry) => entry.message.includes('nothing pending'))).toBe(true)
  })

  it('有待复评：建批（最多 5 条/最老先）、唤醒文案含 3h/未来预期/炒冷饭与批次 id', async () => {
    const { store, state } = seeded()
    const ids = ['old', 'mid', 'new'].map((key) => pooled(store, state, key))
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
  })

  it('已有未用批次 → no-op 不重复叫醒；唤醒失败 → 作废批次', async () => {
    const { store, state } = seeded()
    pooled(store, state, 'one')
    const log = fakeLog()
    let wakes = 0
    await runCandidateTimelinessJob(log, { wake: async () => { wakes += 1; return { ok: false, code: 'bot-busy', attempts: 1 } as never } })
    expect(wakes).toBe(1)
    expect(store.activeTimelinessBatch()).toBeUndefined()
    expect(log.entries.some((entry) => entry.message.includes('wake failed'))).toBe(true)
  })

  it('§9.37.3 事件入队：有待复评且无活跃批才入队；已有活跃批不重复入队', async () => {
    const { store, state, enqueued } = seeded()
    requestCandidateTimeliness()
    await Promise.resolve()
    expect(enqueued.timeliness).toBe(0)
    pooled(store, state, 'evt')
    requestCandidateTimeliness()
    await Promise.resolve()
    expect(enqueued.timeliness).toBe(1)
    await runCandidateTimelinessJob(fakeLog(), { wake: async () => ({ ok: true, code: 'started', attempts: 1 }) as never })
    expect(store.activeTimelinessBatch()).toBeDefined()
    requestCandidateTimeliness()
    await Promise.resolve()
    expect(enqueued.timeliness).toBe(1)
  })

  it('§9.37.3 复评成功后仍有待复评 → 事件入队下一批', async () => {
    const { store, state, enqueued } = seeded()
    for (let index = 0; index < 7; index += 1) pooled(store, state, `next-${String(index)}`)
    await runCandidateTimelinessJob(fakeLog(), { wake: async () => ({ ok: true, code: 'started', attempts: 1 }) as never })
    const batch = store.activeTimelinessBatch()!
    const toolPort = createCandidateToolPort(store)
    expect(toolPort.reviewCandidatesByBatch({
      batchId: batch.batchId,
      verdicts: batch.items.map((item) => ({ candidateId: item.candidateId, action: 'keep', reason: '非实际值，保持' }))
    })).toMatchObject({ ok: true })
    expect(store.hasPendingTimelinessCandidates()).toBe(true)
    expect(enqueued.timeliness).toBe(1)
  })

  it('§9.37.3 60s expiry 兜底：有 pending 且无活跃批才入队一次；wake 失败后由它补入队', async () => {
    const { store, state, enqueued, port } = seeded()
    pooled(store, state, 'heal')
    await runCandidateExpiryJob({ log: fakeLog().log }, { port })
    expect(enqueued.timeliness).toBe(1)
    await runCandidateTimelinessJob(fakeLog(), { wake: async () => ({ ok: true, code: 'started', attempts: 1 }) as never })
    await runCandidateExpiryJob({ log: fakeLog().log }, { port })
    expect(enqueued.timeliness).toBe(1)
    const second = seeded()
    pooled(second.store, second.state, 'heal-fail')
    await runCandidateTimelinessJob(fakeLog(), { wake: async () => ({ ok: false, code: 'bot-busy', attempts: 1 }) as never })
    expect(second.store.activeTimelinessBatch()).toBeUndefined()
    await runCandidateExpiryJob({ log: fakeLog().log }, { port: second.port })
    expect(second.enqueued.timeliness).toBe(1)
  })
})
