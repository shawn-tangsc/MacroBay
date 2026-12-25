import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { setCandidateJobPort, type CandidateJobPort } from './candidateJobPorts'
import { runCandidateGateJob } from './candidateGateJob'
import { runCandidateExpiryJob } from './candidateExpiryJob'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'
import { handleDecidePostCandidate, handleRetryPostCandidate, handleSubmitPostCandidate } from './toolHandlers'

const NOW = 40_000_000_000
const HOUR = 3_600_000
const MINUTE = 60_000

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(database, () => state.now)
  return { database, store, state }
}

function submit(store: ReturnType<typeof createPublishBoardStore>, state: { now: number }, key: string, extra: Record<string, unknown> = {}): string {
  state.now += 1_000
  const result = store.submitCandidate({
    pool: 'material', contentKind: 'text', text: `候选 ${key}`,
    providerKind: 'agent', providerId: 'intelligence', providerLabel: '申猴',
    sourceKind: 'news', sourceRef: key, sourceLabel: key, idempotencyKey: key,
    ...extra
  })
  if (!result.ok) throw new Error(result.detail)
  return result.candidate.id
}

function jobPortOf(store: ReturnType<typeof createPublishBoardStore>, enqueued: { count: number }): CandidateJobPort {
  return {
    enqueueGate: async () => { enqueued.count += 1 },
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
  setCandidateToolPort(undefined)
})

describe('S3 候选初读作业（we-media.candidate-gate）', () => {
  it('FIFO：取最老 pending_gate、CAS 占用 + gate_session_id、一次只判一条；判定后再叫下一条', async () => {
    const { database, store, state } = seeded()
    const first = submit(store, state, 'first')
    const second = submit(store, state, 'second')
    const calls: Array<{ botName: string; text: string; idempotencyKey: string }> = []
    const wake = async (input: { botName: string; text: string; idempotencyKey: string }) => {
      calls.push(input)
      return { ok: true as const, botId: 'snake-bot', attempts: 1 }
    }
    const { log } = fakeLog()
    const enqueued = { count: 0 }
    const port = jobPortOf(store, enqueued)

    await runCandidateGateJob({ log }, { port, wake: wake as never })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.botName).toBe('巳蛇 · 新闻编辑部')
    expect(calls[0]!.text).toContain(`candidateId：${first}`)
    expect(calls[0]!.text).toContain('gateSessionId：')
    expect(calls[0]!.idempotencyKey).toBe(`we-media.candidate-gate:${first}:1`)
    const firstSession = (database.prepare('select gate_session_id from we_media_candidate where id = ?').get(first) as { gate_session_id: string }).gate_session_id
    expect(calls[0]!.text).toContain(firstSession)
    expect(store.candidateDetail(second)?.status).toBe('pending_gate')
    expect((database.prepare('select gate_session_id from we_media_candidate where id = ?').get(second) as { gate_session_id: string | null }).gate_session_id).toBeNull()

    // 已有在判会话：再次入队不占用第二条。
    await runCandidateGateJob({ log }, { port, wake: wake as never })
    expect(calls).toHaveLength(1)
    expect((database.prepare('select gate_session_id from we_media_candidate where id = ?').get(second) as { gate_session_id: string | null }).gate_session_id).toBeNull()

    // 会话不匹配拒绝；会话匹配才落库并清占用；然后才轮到下一条。
    expect(store.decideCandidate({
      candidateId: first, sessionId: 'wrong-session', outcome: 'accept', score: { audience: 3, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 }, canWrite: 'writable', validityKind: 'none'
    })).toMatchObject({ ok: false, reason: 'session-mismatch' })
    expect(store.decideCandidate({
      candidateId: first, sessionId: firstSession, outcome: 'accept', score: { audience: 3, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 }, canWrite: 'writable', validityKind: 'none', reason: '可写'
    })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted' })
    expect((database.prepare('select gate_session_id from we_media_candidate where id = ?').get(first) as { gate_session_id: string | null }).gate_session_id).toBeNull()
    // 重复判定 / 并发只一次成功。
    expect(store.decideCandidate({
      candidateId: first, sessionId: firstSession, outcome: 'accept', score: { audience: 3, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 }, canWrite: 'writable', validityKind: 'none'
    })).toEqual({ ok: true, status: 'pooled', idempotent: true })

    await runCandidateGateJob({ log }, { port, wake: wake as never })
    expect(calls).toHaveLength(2)
    expect(calls[1]!.text).toContain(`candidateId：${second}`)
    expect(calls[1]!.idempotencyKey).toBe(`we-media.candidate-gate:${second}:1`)
  })

  it('P1 初读合并：唤醒要求 read_post_candidate（自带 context/hotTopics）再 decide_post_candidate；仅 nextCursor 时允许旧 list 翻页', async () => {
    const { store, state } = seeded()
    submit(store, state, 'p1-wake')
    const calls: string[] = []
    const wake = async (input: { text: string }) => {
      calls.push(input.text)
      return { ok: true as const, botId: 'snake-bot', attempts: 1 }
    }
    await runCandidateGateJob({ log: fakeLog().log }, { port: jobPortOf(store, { count: 0 }), wake: wake as never })
    expect(calls).toHaveLength(1)
    const text = calls[0]!
    expect(text).toContain('read_post_candidate({ gateSessionId, candidateId })')
    expect(text).toContain('context')
    expect(text).toContain('hotTopics')
    expect(text).toContain('decide_post_candidate')
    expect(text).toContain('nextCursor')
    expect(text).toContain('list_post_candidate_context')
    expect(text).toContain('没有 `nextCursor` 不要调旧工具')
    expect(text.indexOf('read_post_candidate')).toBeLessThan(text.indexOf('decide_post_candidate'))
  })

  it('图片不可读直接 gate_failed（不叫醒），并按队列继续下一条', async () => {
    const { store, state } = seeded()
    const image = submit(store, state, 'image', {
      contentKind: 'image', text: '', imageRef: 'blob-ref', imageState: 'failed', imageError: 'image-download-not-wired'
    })
    const text = submit(store, state, 'text-only')
    const calls: string[] = []
    const wake = async (input: { text: string }) => { calls.push(input.text); return { ok: true as const, botId: 'snake-bot', attempts: 1 } }
    await runCandidateGateJob({ log: fakeLog().log }, { port: jobPortOf(store, { count: 0 }), wake: wake as never })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain(`candidateId：${text}`)
    const failed = store.candidateDetail(image)!
    expect(failed.status).toBe('gate_failed')
    expect(failed.statusReason).toBe('image-unreadable')
    expect(failed.recentDecision).toMatchObject({ kind: 'gate', outcome: 'failed', decidedByKind: 'system', decidedBy: 'candidate-gate' })
    expect(store.candidateDetail(text)?.status).toBe('pending_gate')
  })

  it('叫醒失败 → gate_failed（可重试）、入队下一条；retry 回 pending_gate 后可再次初读（attempt 递增）', async () => {
    const { store, state } = seeded()
    const id = submit(store, state, 'wake-fail')
    const enqueued = { count: 0 }
    const port = jobPortOf(store, enqueued)
    setCandidateJobPort(port)
    const failWake = async () => ({ ok: false as const, code: 'bot-not-found', attempts: 1 })
    resetHallStreamForTests()
    await runCandidateGateJob({ log: fakeLog().log }, { port, wake: failWake as never })
    expect(enqueued.count).toBe(1)
    expect(store.candidateDetail(id)).toMatchObject({ status: 'gate_failed', statusReason: 'wake-failed' })
    const failedLine = readHallLines().find((line) => line.text.includes('判定未成'))
    expect(failedLine?.parts?.some((part) => part.kind === 'failure')).toBe(true)
    expect(store.retryCandidate({ candidateId: id, reason: '重试' })).toEqual({ ok: true, status: 'pending_gate' })
    expect(store.candidateDetail(id)?.status).toBe('pending_gate')

    const keys: string[] = []
    const okWake = async (input: { idempotencyKey: string }) => {
      keys.push(input.idempotencyKey)
      return { ok: true as const, botId: 'snake-bot', attempts: 1 }
    }
    await runCandidateGateJob({ log: fakeLog().log }, { port, wake: okWake as never })
    expect(keys).toEqual([`we-media.candidate-gate:${id}:2`])
  })

  it('到期 job 清扫初读占用超时：先释放占用并重排 pending_gate，达到 3 次尝试上限才 gate_failed(timeout)', async () => {
    const { database, store, state } = seeded()
    const id = submit(store, state, 'timeout')
    const keys: string[] = []
    const wake = async (input: { idempotencyKey: string }) => {
      keys.push(input.idempotencyKey)
      return { ok: true as const, botId: 'snake-bot', attempts: 1 }
    }
    const enqueued = { count: 0 }
    const port = jobPortOf(store, enqueued)
    await runCandidateGateJob({ log: fakeLog().log }, { port, wake: wake as never })
    expect(keys).toEqual([`we-media.candidate-gate:${id}:1`])
    const rowOf = () => database.prepare(
      'select status, gate_session_id, gate_claimed_at, gate_attempts, gate_last_error from we_media_candidate where id = ?'
    ).get(id) as Record<string, unknown>
    const gateDecisionCount = () => Number((database.prepare(
      "select count(*) as n from we_media_candidate_decision where candidate_id = ? and kind = 'gate'"
    ).get(id) as { n: number }).n)
    const latestDecision = () => database.prepare(
      'select kind, from_status, to_status, outcome, reason, decided_by_kind, decided_by from we_media_candidate_decision where candidate_id = ? order by id desc limit 1'
    ).get(id) as Record<string, unknown>

    // 第 1 次超时：释放占用、仍为 pending_gate、重新入队，不写失败结论。
    state.now += 10 * MINUTE + 1
    await runCandidateExpiryJob({ log: fakeLog().log }, { port })
    expect(enqueued.count).toBe(1)
    expect(rowOf()).toMatchObject({
      status: 'pending_gate', gate_session_id: null, gate_claimed_at: null, gate_attempts: 1, gate_last_error: 'timeout'
    })
    expect(store.hasPendingGate()).toBe(true)
    expect(gateDecisionCount()).toBe(0)
    expect(latestDecision()).toMatchObject({
      kind: 'retry', from_status: 'pending_gate', to_status: 'pending_gate',
      outcome: 'gate-timeout-requeue', reason: 'timeout',
      decided_by_kind: 'system', decided_by: 'candidate-gate'
    })

    // 第 2 次初读再占用 → 第 2 次超时释放 → 第 3 次初读再占用。
    await runCandidateGateJob({ log: fakeLog().log }, { port, wake: wake as never })
    expect(keys).toEqual([`we-media.candidate-gate:${id}:1`, `we-media.candidate-gate:${id}:2`])
    state.now += 10 * MINUTE + 1
    await runCandidateExpiryJob({ log: fakeLog().log }, { port })
    expect(enqueued.count).toBe(2)
    expect(rowOf()).toMatchObject({
      status: 'pending_gate', gate_session_id: null, gate_claimed_at: null, gate_attempts: 2
    })
    await runCandidateGateJob({ log: fakeLog().log }, { port, wake: wake as never })
    expect(keys).toEqual([
      `we-media.candidate-gate:${id}:1`, `we-media.candidate-gate:${id}:2`, `we-media.candidate-gate:${id}:3`
    ])

    // 第 3 次超时：达到尝试上限 → gate_failed(timeout) + 清占用 + decision(gate, failed)。
    state.now += 10 * MINUTE + 1
    await runCandidateExpiryJob({ log: fakeLog().log }, { port })
    // 第 3 次直接 gate_failed，没有释放重排、也没有其他未占用 pending_gate → 不再入队。
    expect(enqueued.count).toBe(2)
    const detail = store.candidateDetail(id)!
    expect(detail.status).toBe('gate_failed')
    expect(detail.statusReason).toBe('timeout')
    expect(rowOf()).toMatchObject({
      status: 'gate_failed', gate_session_id: null, gate_claimed_at: null, gate_attempts: 3, gate_last_error: 'timeout'
    })
    expect(detail.recentDecision).toMatchObject({ kind: 'gate', outcome: 'failed', reason: 'timeout', decidedByKind: 'system' })
    expect(store.retryCandidate({ candidateId: id })).toEqual({ ok: true, status: 'pending_gate' })
  })

  it('到期 job 移出 pooled 到期候选：expired + expired_at + decision(expire, system)；不碰 picked/used/不设，不叫醒', async () => {
    const { database, store, state } = seeded()
    const accepted = (key: string, validUntil: number | undefined): string => {
      const id = submit(store, state, key)
      const sessionId = `sess-${key}`
      const claimed = store.claimNextPendingGate(sessionId)
      expect(claimed?.candidate.id).toBe(id)
      const decision = store.decideCandidate({
        candidateId: id, sessionId, outcome: 'accept', score: { audience: 3, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 }, canWrite: 'writable',
        validityKind: validUntil === undefined ? 'none' : 'until_next_release',
        ...(validUntil === undefined ? {} : { validUntil })
      })
      expect(decision).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted' })
      return id
    }
    const due = accepted('due', NOW + HOUR)
    const future = accepted('future', NOW + 10 * HOUR)
    const none = accepted('none', undefined)
    const picked = accepted('picked', NOW + HOUR)
    database.prepare(`update we_media_candidate set status = 'picked', picked_post_id = 'post-1' where id = ?`).run(picked)
    const used = accepted('used', NOW + HOUR)
    database.prepare(`update we_media_candidate set status = 'used', used_at = ? where id = ?`).run(state.now, used)
    state.now += HOUR + 1
    const wakeCalls = { count: 0 }
    const wake = async () => { wakeCalls.count += 1; return { ok: true as const, botId: 'snake-bot', attempts: 1 } }
    void wake
    const enqueued = { count: 0 }
    await runCandidateExpiryJob({ log: fakeLog().log }, { port: jobPortOf(store, enqueued) })
    expect(wakeCalls.count).toBe(0)
    expect(store.candidateDetail(due)).toMatchObject({ status: 'expired', expiredAt: state.now })
    expect(store.candidateDetail(due)?.recentDecision).toMatchObject({ kind: 'expire', decidedByKind: 'system' })
    expect(store.candidateDetail(future)?.status).toBe('pooled')
    expect(store.candidateDetail(none)?.status).toBe('pooled')
    expect(store.candidateDetail(picked)?.status).toBe('picked')
    expect(store.candidateDetail(used)?.status).toBe('used')
    expect(enqueued.count).toBe(0)
  })

  it('工具链写入/判定/重试成功后入队初读作业（只经单一写口）', async () => {
    const { store } = seeded()
    const enqueued = { count: 0 }
    setCandidateJobPort(jobPortOf(store, enqueued))
    setCandidateToolPort(createCandidateToolPort(store))
    const submitted = await handleSubmitPostCandidate({
      pool: 'material', contentKind: 'text', text: '工具投递正文', submittedBy: 'intelligence'
    }) as { ok: true; candidateId: string }
    expect(enqueued.count).toBe(1)
    const claimed = store.claimNextPendingGate('sess-tool')
    expect(claimed?.candidate.id).toBe(submitted.candidateId)
    await expect(handleDecidePostCandidate({
      candidateId: submitted.candidateId, gateSessionId: 'sess-tool', outcome: 'failed', reason: '读不到'
    })).resolves.toEqual({ ok: true, status: 'gate_failed' })
    expect(enqueued.count).toBe(2)
    await expect(handleRetryPostCandidate({ candidateId: submitted.candidateId, reason: '重试' })).resolves.toEqual({ ok: true, status: 'pending_gate' })
    expect(enqueued.count).toBe(3)
  })

  it('到期 job 自愈 pending_gate 积压：无在判会话且有未占用 pending_gate → 每轮入队 gate；有在判会话不入队', async () => {
    const { store, state } = seeded()
    const first = submit(store, state, 'backlog-1')
    const enqueued = { count: 0 }
    const port = jobPortOf(store, enqueued)
    await runCandidateExpiryJob({ log: fakeLog().log }, { port })
    expect(enqueued.count).toBe(1)
    expect(store.candidateDetail(first)?.status).toBe('pending_gate')
    // 有在判会话且还有未占用 pending_gate：不重复入队（一次只判一条）。
    const claimed = store.claimNextPendingGate('sess-in-flight')
    expect(claimed?.candidate.id).toBe(first)
    submit(store, state, 'backlog-2')
    await runCandidateExpiryJob({ log: fakeLog().log }, { port })
    expect(enqueued.count).toBe(1)
    // 在判释放后仍积压 → 重新入队自愈。
    store.failGateCandidate({ candidateId: first, reason: 'wake-failed', sessionId: 'sess-in-flight' })
    await runCandidateExpiryJob({ log: fakeLog().log }, { port })
    expect(enqueued.count).toBe(2)
  })
})
