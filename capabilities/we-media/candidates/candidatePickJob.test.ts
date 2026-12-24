import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { createPublishBoardStore } from '../store/publishBoardStore'
import { setCandidateJobPort, type CandidateJobPort } from './candidateJobPorts'
import { runCandidatePickJob } from './candidatePickJob'
import { createCandidateToolPort } from './candidateToolPorts'

const NOW = 70_000_000_000

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(database, () => state.now)
  return { database, store, state }
}

function jobPortOf(store: ReturnType<typeof createPublishBoardStore>): CandidateJobPort {
  return {
    enqueueGate: async () => undefined,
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
}

function pooled(store: ReturnType<typeof createPublishBoardStore>, state: { now: number }, key: string, pool: 'material' | 'view' = 'material'): string {
  state.now += 1_000
  const submitted = store.submitCandidate({
    pool, contentKind: 'text', text: `候选 ${key}`,
    providerKind: 'agent', providerId: 'intelligence', providerLabel: '申猴',
    sourceKind: 'news', sourceRef: key, sourceLabel: key, idempotencyKey: key
  })
  if (!submitted.ok) throw new Error(submitted.detail)
  const id = submitted.candidate.id
  const claimed = store.claimNextPendingGate(`sess-${key}`)
  expect(claimed?.candidate.id).toBe(id)
  expect(store.decideCandidate({
    candidateId: id, sessionId: `sess-${key}`, outcome: 'accept', canWrite: 'writable', validityKind: 'none', reason: '可写'
  })).toEqual({ ok: true, status: 'pooled' })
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

afterEach(() => { setCandidateJobPort(undefined) })

describe('S4 候选挑选作业（we-media.candidate-pick）', () => {
  it('生成 30 分钟一次性 pickPass 并叫醒巳蛇（含 pass 与池可挑数）；未用未过期内复用同一 pass', async () => {
    const { database, store, state } = seeded()
    const material = pooled(store, state, 'm')
    const view = pooled(store, state, 'v', 'view')
    const calls: Array<{ botName: string; text: string; idempotencyKey: string }> = []
    const wake = async (input: { botName: string; text: string; idempotencyKey: string }) => {
      calls.push(input)
      return { ok: true as const, botId: 'snake-bot', attempts: 1 }
    }
    const log = fakeLog()
    const port = jobPortOf(store)
    setCandidateJobPort(port)
    await runCandidatePickJob({ log: log.log, jobRunId: 'pick-run-1' }, { port, wake: wake as never })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.botName).toBe('巳蛇 · 新闻编辑部')
    expect(calls[0]!.idempotencyKey).toBe('we-media.candidate-pick:pick-run-1')
    const pass = /pickPass：(pick-[0-9a-f-]+)/u.exec(calls[0]!.text)?.[1] ?? ''
    expect(pass).not.toBe('')
    expect(calls[0]!.idempotencyKey).not.toContain(pass)
    expect(calls[0]!.text).toContain(`pickPass：${pass}`)
    expect(calls[0]!.text).toContain('素材 1 条、观点 1 条')
    expect(calls[0]!.text).toContain('primaryMaterialId 或 primaryViewId')
    expect(calls[0]!.text).toContain('只给 primaryViewId 时观点作主内容')
    expect(calls[0]!.text).toContain('只当观点、不当事实与读数')
    const row = database.prepare('select * from we_media_candidate_pick_pass where pass = ?').get(pass) as Record<string, unknown>
    expect(row).toMatchObject({ used_at: null, trigger: 'gate-accept' })
    expect(Number(row.expires_at)).toBe(Number(row.created_at) + 30 * 60_000)
    // pass 不上日志（metadata 与文本都不带）。
    expect(JSON.stringify(log.entries)).not.toContain(pass)
    // 未用未过期：第二次 accept 复用同一 pass，但幂等键用本次 jobRunId（不同键），确保真的再次叫醒。
    await runCandidatePickJob({ log: log.log, jobRunId: 'pick-run-2' }, { port, wake: wake as never })
    expect(calls).toHaveLength(2)
    expect(calls[1]!.idempotencyKey).toBe('we-media.candidate-pick:pick-run-2')
    expect(calls[1]!.idempotencyKey).not.toBe(calls[0]!.idempotencyKey)
    expect(calls[1]!.idempotencyKey).not.toContain(pass)
    expect(calls[1]!.text).toContain(`pickPass：${pass}`)
    // pass 不进候选留痕（detail/decision 无 pass）。
    expect(JSON.stringify(store.candidateDetail(material))).not.toContain(pass)
    expect(JSON.stringify(store.candidateDetail(view))).not.toContain(pass)
  })

  it('叫醒失败只记日志，不改候选状态；pass 留着仍可在下次复用', async () => {
    const { database, store, state } = seeded()
    const material = pooled(store, state, 'm')
    const log = fakeLog()
    const port = jobPortOf(store)
    const failWake = async () => ({ ok: false as const, code: 'bot-not-found', attempts: 1 })
    await runCandidatePickJob({ log: log.log, jobRunId: 'pick-run-fail' }, { port, wake: failWake as never })
    expect(store.candidateDetail(material)?.status).toBe('pooled')
    expect(log.entries.some((entry) => entry.level === 'warn' && entry.message.includes('wake failed'))).toBe(true)
    const pass = database.prepare('select pass, used_at, expires_at from we_media_candidate_pick_pass').get() as { pass: string; used_at: number | null; expires_at: number }
    expect(pass.used_at).toBeNull()
    expect(pass.expires_at).toBeGreaterThan(state.now)
    expect(JSON.stringify(log.entries)).not.toContain(pass.pass)
  })

  it('初读 accept 入池后经工具端口入队挑选作业（一次）；reject/failed 不入队', () => {
    const { database, store, state } = seeded()
    let pickEnqueued = 0
    setCandidateJobPort({
      ...jobPortOf(store),
      enqueuePick: async () => { pickEnqueued += 1 }
    })
    const port = createCandidateToolPort(store)
    const make = (key: string): string => {
      state.now += 1_000
      const submitted = store.submitCandidate({
        pool: 'material', contentKind: 'text', text: `候选 ${key}`,
        providerKind: 'agent', providerId: 'intelligence', providerLabel: '申猴',
        sourceKind: 'news', sourceRef: key, sourceLabel: key, idempotencyKey: key
      })
      if (!submitted.ok) throw new Error(submitted.detail)
      const id = submitted.candidate.id
      database.prepare('update we_media_candidate set gate_session_id = ? where id = ?').run(`sess-${key}`, id)
      return id
    }
    const accepted = make('accept')
    expect(port.decideCandidate({
      candidateId: accepted, sessionId: 'sess-accept', outcome: 'accept',
      canWrite: 'writable', validityKind: 'none', reason: '可写'
    })).toEqual({ ok: true, status: 'pooled' })
    expect(pickEnqueued).toBe(1)
    const rejected = make('reject')
    expect(port.decideCandidate({
      candidateId: rejected, sessionId: 'sess-reject', outcome: 'reject',
      canWrite: 'unwritable', validityKind: 'none', reason: '不值'
    })).toEqual({ ok: true, status: 'rejected' })
    const failed = make('failed')
    expect(port.decideCandidate({
      candidateId: failed, sessionId: 'sess-failed', outcome: 'failed', reason: '读不到'
    })).toEqual({ ok: true, status: 'gate_failed' })
    expect(pickEnqueued).toBe(1)
  })
})
