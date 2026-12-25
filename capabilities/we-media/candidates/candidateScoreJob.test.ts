import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { createPublishBoardStore } from '../store/publishBoardStore'
import type { CandidateJobPort } from './candidateJobPorts'
import { requestCandidateScore, setCandidateJobPort } from './candidateJobPorts'
import { createCandidateToolPort } from './candidateToolPorts'
import { candidateScoreWakeKeyOf, candidateScoreWakeTextOf, runCandidateScoreJob } from './candidateScoreJob'
import { runCandidateExpiryJob } from './candidateExpiryJob'

const NOW = 40_000_000_000
const SCORE = { audience: 4, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 } as const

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
    expireScoreBatches: () => store.expireScoreBatches(),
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

function pooledUnscored(
  database: DatabaseSync,
  store: ReturnType<typeof createPublishBoardStore>,
  state: { now: number },
  key: string,
  text = `候选 ${key}`
): string {
  state.now += 1_000
  const submitted = store.submitCandidate({
    pool: 'material', contentKind: 'text', text,
    providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
    sourceKind: 'analysis', sourceRef: `topic:${key}`, sourceLabel: key, idempotencyKey: `key-${key}`
  })
  if (!submitted.ok) throw new Error(submitted.detail)
  const id = submitted.candidate.id
  store.claimNextPendingGate(`sess-${key}`)
  store.decideCandidate({
    candidateId: id, sessionId: `sess-${key}`, outcome: 'accept', canWrite: 'writable', validityKind: 'none', score: SCORE
  })
  database.prepare(
    `update we_media_candidate
        set score_total = null, score_audience = null, score_hook = null, score_wallet = null,
            score_timing = null, score_source = null, score_writable = null, scored_at = null,
            score_content_hash = null, score_version = null, score_origin = null
      where id = ?`
  ).run(id)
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

describe('§9.13.5 现有池补评分 job（we-media.candidate-score）', () => {
  it('无待补评：不建批次不 wake，日志 remaining=0；无待评不入队', async () => {
    const { state } = seeded()
    const wake = async () => { throw new Error('should not wake') }
    const { log, entries } = fakeLog()
    await runCandidateScoreJob({ log }, { wake: wake as never, now: () => state.now })
    expect(entries.some((entry) => entry.level === 'info' && entry.metadata?.remaining === 0)).toBe(true)
  })

  it('取最多 5 条建批并 wake 巳蛇一次；有未用未过期批次则 no-op；唤醒文案含 batchId/每条原文/交分指令', async () => {
    const { database, store, state } = seeded()
    for (let index = 0; index < 7; index += 1) pooledUnscored(database, store, state, `k${index}`)
    const calls: Array<{ botName: string; text: string; idempotencyKey: string }> = []
    const wake = async (input: { botName: string; text: string; idempotencyKey: string }) => {
      calls.push(input)
      return { ok: true as const, botId: 'snake-bot', attempts: 1 }
    }
    const { log } = fakeLog()
    await runCandidateScoreJob({ log }, { wake: wake as never, now: () => state.now })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.botName).toContain('巳蛇')
    expect(calls[0]!.text).toContain('scoreBatchId')
    expect(calls[0]!.text).toContain('score_post_candidates')
    expect(calls[0]!.text).toContain('候选 k0')
    expect(calls[0]!.text).not.toContain('候选 k5')
    const batch = store.activeScoreBatch()!
    expect(batch.items).toHaveLength(5)
    expect(calls[0]!.idempotencyKey).toBe(candidateScoreWakeKeyOf(batch.batchId))
    expect(candidateScoreWakeTextOf(batch.batchId, store.pendingScoreCandidates(5, 6_000))).toContain('六维评分表')

    await runCandidateScoreJob({ log }, { wake: wake as never, now: () => state.now })
    expect(calls).toHaveLength(1)
  })

  it('wake 失败作废批次并记 warn，下次重试可再建；交分后清零不再建批/叫醒', async () => {
    const { database, store, state } = seeded()
    const ids = [0, 1, 2].map((index) => pooledUnscored(database, store, state, `m${index}`))
    const failWake = async () => ({ ok: false as const, code: 'bot-busy', attempts: 0 })
    const { log, entries } = fakeLog()
    await runCandidateScoreJob({ log }, { wake: failWake as never, now: () => state.now })
    expect(store.activeScoreBatch()).toBeUndefined()
    expect(entries.some((entry) => entry.level === 'warn' && entry.message.includes('wake failed'))).toBe(true)
    expect(store.pendingScoreCandidates().length).toBe(3)

    const okWake = async () => ({ ok: true as const, botId: 'snake-bot', attempts: 1 })
    await runCandidateScoreJob({ log }, { wake: okWake as never, now: () => state.now })
    const batch = store.activeScoreBatch()!
    expect(store.scoreCandidatesByBatch({
      batchId: batch.batchId,
      scores: ids.map((candidateId) => ({ candidateId, score: SCORE }))
    })).toMatchObject({ ok: true, scored: 3 })
    await runCandidateScoreJob({ log }, { wake: okWake as never, now: () => state.now })
    expect(store.pendingScoreCandidates().length).toBe(0)
  })

  it('§9.37.3 事件入队：有待评且无活跃批才入队；已有活跃批不重复入队', async () => {
    const { database, store, state, enqueued } = seeded()
    requestCandidateScore()
    await Promise.resolve()
    expect(enqueued.score).toBe(0)
    pooledUnscored(database, store, state, 'evt-1')
    requestCandidateScore()
    await Promise.resolve()
    expect(enqueued.score).toBe(1)
    // 建出活跃批后，同一待评集合不再入队。
    await runCandidateScoreJob({ log: fakeLog().log }, { wake: async () => ({ ok: true as const, botId: 'snake-bot', attempts: 1 }) as never, now: () => state.now })
    expect(store.activeScoreBatch()).toBeDefined()
    requestCandidateScore()
    await Promise.resolve()
    expect(enqueued.score).toBe(1)
  })

  it('§9.37.3 交分成功后仍有 pending → 事件入队下一批', async () => {
    const { database, store, state, enqueued } = seeded()
    for (let index = 0; index < 7; index += 1) pooledUnscored(database, store, state, `next-${String(index)}`)
    await runCandidateScoreJob({ log: fakeLog().log }, { wake: async () => ({ ok: true as const, botId: 'snake-bot', attempts: 1 }) as never, now: () => state.now })
    const batch = store.activeScoreBatch()!
    const toolPort = createCandidateToolPort(store)
    const scores = batch.items.map((item) => ({ candidateId: item.candidateId, score: SCORE }))
    expect(toolPort.scoreCandidatesByBatch({ batchId: batch.batchId, scores })).toMatchObject({ ok: true, scored: 5 })
    expect(store.hasUnscoredCandidates()).toBe(true)
    expect(enqueued.score).toBe(1)
  })

  it('§9.37.3 60s expiry 兜底：有 pending 且无活跃批才入队一次；wake 失败后同样由它补入队', async () => {
    const { database, store, state, enqueued, port } = seeded()
    pooledUnscored(database, store, state, 'heal-1')
    await runCandidateExpiryJob({ log: fakeLog().log }, { port })
    expect(enqueued.score).toBe(1)
    // 活跃批存在（即使 TTL 未过）不再入队。
    await runCandidateScoreJob({ log: fakeLog().log }, { wake: async () => ({ ok: true as const, botId: 'snake-bot', attempts: 1 }) as never, now: () => state.now })
    await runCandidateExpiryJob({ log: fakeLog().log }, { port })
    expect(enqueued.score).toBe(1)
    // wake 失败丢弃批次 → expiry 下一轮补入队。
    const second = seeded()
    pooledUnscored(second.database, second.store, second.state, 'heal-fail')
    await runCandidateScoreJob({ log: fakeLog().log }, { wake: async () => ({ ok: false as const, code: 'bot-busy', attempts: 0 }) as never, now: () => second.state.now })
    expect(second.store.activeScoreBatch()).toBeUndefined()
    await runCandidateExpiryJob({ log: fakeLog().log }, { port: second.port })
    expect(second.enqueued.score).toBe(1)
  })

  it('§9.19 补评批次 TTL 过期 → 及时清理并自动重建下一批，不卡 30 分钟/永久', async () => {
    const { database, store, state } = seeded()
    pooledUnscored(database, store, state, 'expired')
    const calls: Array<{ batchId: string }> = []
    const wake = async (input: { text: string }) => {
      calls.push({ batchId: /scoreBatchId：(.+)/u.exec(input.text)?.[1] ?? '' })
      return { ok: true as const, botId: 'snake-bot', attempts: 1 }
    }
    const { log, entries } = fakeLog()
    await runCandidateScoreJob({ log }, { wake: wake as never, now: () => state.now })
    const first = store.activeScoreBatch()!
    expect(calls).toHaveLength(1)
    // 还没过期：再跑仍 no-op，不重复叫醒。
    await runCandidateScoreJob({ log }, { wake: wake as never, now: () => state.now })
    expect(calls).toHaveLength(1)
    state.now += 30 * 60_000 + 1
    await runCandidateScoreJob({ log }, { wake: wake as never, now: () => state.now })
    expect(calls).toHaveLength(2)
    expect(calls[1]!.batchId).not.toBe(first.batchId)
    expect(entries.some((entry) => entry.level === 'info' && entry.message.includes('expired batches cleared'))).toBe(true)
    const batchRows = database.prepare('select batch_id, used_at from we_media_candidate_score_batch order by created_at asc').all() as Array<Record<string, unknown>>
    expect(batchRows.find((row) => row.batch_id === first.batchId)?.used_at).toBe(state.now)
    expect(store.activeScoreBatch()?.batchId).toBe(calls[1]!.batchId)
  })

  it('正文≤6000 字：整条候选超出时至少先取第一条，不阻断推进', async () => {
    const { database, store, state } = seeded()
    const big = pooledUnscored(database, store, state, 'big', '甲'.repeat(7_000))
    const small = pooledUnscored(database, store, state, 'small', '乙'.repeat(10))
    expect(store.pendingScoreCandidates(5, 6_000).map((item) => item.id)).toEqual([big])
    expect(big).toBeDefined()
    expect(small).toBeDefined()
  })
})
