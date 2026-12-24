import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { createPublishBoardStore } from '../store/publishBoardStore'
import { setCandidateJobPort, type CandidateJobPort } from './candidateJobPorts'
import { runCandidatePickJob } from './candidatePickJob'
import { createCandidatePickRequest } from './candidatePickRequest'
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
    pickableCounts: () => store.pickableCounts(),
    pickableMainCounts: () => store.pickableMainCounts(),
    activePickPass: () => store.activePickPass(),
    invalidatePickPass: (pass) => store.invalidatePickPass(pass)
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
    await runCandidatePickJob({ log: log.log, jobRunId: 'pick-run-1' }, { port, wake: wake as never }, { trigger: 'user-button' })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.botName).toBe('巳蛇 · 新闻编辑部')
    expect(calls[0]!.idempotencyKey).toMatch(/^we-media\.candidate-pick:user:\d+$/u)
    const pass = /pickPass：(pick-[0-9a-f-]+)/u.exec(calls[0]!.text)?.[1] ?? ''
    expect(pass).not.toBe('')
    expect(calls[0]!.idempotencyKey).not.toContain(pass)
    expect(calls[0]!.text).toContain(`pickPass：${pass}`)
    expect(calls[0]!.text).toContain('用户点了「生成帖子」')
    expect(calls[0]!.text).toContain('AI 自己判断，代码不设分数/门槛')
    expect(calls[0]!.text).toContain('`primaryMaterialId`')
    expect(calls[0]!.text).toContain('`primaryViewId`')
    expect(calls[0]!.text).toContain('只当观点不当事实与读数')
    const row = database.prepare('select * from we_media_candidate_pick_pass where pass = ?').get(pass) as Record<string, unknown>
    expect(row).toMatchObject({ used_at: null, trigger: 'user-button' })
    expect(calls[0]!.idempotencyKey).toBe(`we-media.candidate-pick:user:${String(row.created_at)}`)
    expect(Number(row.expires_at)).toBe(Number(row.created_at) + 30 * 60_000)
    // pass 不上日志（metadata 与文本都不带）。
    expect(JSON.stringify(log.entries)).not.toContain(pass)
    // 未用未过期：同一 pass（同 createdAt）再次作业复用同一 pass，幂等键同键（由宿主去重）。
    await runCandidatePickJob({ log: log.log, jobRunId: 'pick-run-2' }, { port, wake: wake as never }, { trigger: 'user-button' })
    expect(calls).toHaveLength(2)
    expect(calls[1]!.idempotencyKey).toBe(calls[0]!.idempotencyKey)
    expect(calls[1]!.idempotencyKey).not.toContain(pass)
    expect(calls[1]!.text).toContain(`pickPass：${pass}`)
    // pass 不进候选留痕（detail/decision 无 pass）。
    expect(JSON.stringify(store.candidateDetail(material))).not.toContain(pass)
    expect(JSON.stringify(store.candidateDetail(view))).not.toContain(pass)
  })

  it('叫醒失败释放 user-button pass：不改候选；下次点击重新 handed 并可再次叫醒（不陷入 30 分钟 busy）', async () => {
    const { database, store, state } = seeded()
    const material = pooled(store, state, 'm')
    const log = fakeLog()
    const port = jobPortOf(store)
    const wakes: Array<{ text: string; idempotencyKey: string }> = []
    const failWake = async (input: { text: string; idempotencyKey: string }) => {
      wakes.push(input)
      return { ok: false as const, code: 'bot-not-found', attempts: 1 }
    }
    await runCandidatePickJob({ log: log.log, jobRunId: 'pick-run-fail' }, { port, wake: failWake as never }, { trigger: 'user-button' })
    expect(store.candidateDetail(material)?.status).toBe('pooled')
    expect(log.entries.some((entry) => entry.level === 'warn' && entry.message.includes('wake failed'))).toBe(true)
    const pass = database.prepare('select pass, used_at, expires_at from we_media_candidate_pick_pass').get() as { pass: string; used_at: number | null; expires_at: number }
    expect(pass.used_at).not.toBeNull()
    expect(pass.expires_at).toBeGreaterThan(state.now)
    expect(store.activePickPass()).toBeUndefined()
    expect(JSON.stringify(log.entries)).not.toContain(pass.pass)
    // 下次点击：不再 busy → 重新入队 handed。
    await expect(createCandidatePickRequest({ port })()).resolves.toEqual({ ok: true, code: 'handed' })
    // 下一次作业签发新 pass 并再次叫醒（新 createdAt → 新幂等键）。
    state.now += 1_000
    const okWake = async (input: { text: string; idempotencyKey: string }) => {
      wakes.push(input)
      return { ok: true as const, botId: 'snake-bot', attempts: 1 }
    }
    await runCandidatePickJob({ log: log.log, jobRunId: 'pick-run-ok' }, { port, wake: okWake as never }, { trigger: 'user-button' })
    expect(wakes).toHaveLength(2)
    const secondPass = /pickPass：(pick-[0-9a-f-]+)/u.exec(wakes[1]!.text)?.[1] ?? ''
    expect(secondPass).not.toBe('')
    expect(secondPass).not.toBe(pass.pass)
    expect(wakes[1]!.idempotencyKey).not.toBe(wakes[0]!.idempotencyKey)
    expect(store.activePickPass()).toMatchObject({ pass: secondPass, trigger: 'user-button' })
  })

  it('初读 accept 只入池：不入队挑选、不签 pass、不叫醒（reject/failed 同样）', () => {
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
    expect(pickEnqueued).toBe(0)
    const rejected = make('reject')
    expect(port.decideCandidate({
      candidateId: rejected, sessionId: 'sess-reject', outcome: 'reject',
      canWrite: 'unwritable', validityKind: 'none', reason: '不值'
    })).toEqual({ ok: true, status: 'rejected' })
    const failed = make('failed')
    expect(port.decideCandidate({
      candidateId: failed, sessionId: 'sess-failed', outcome: 'failed', reason: '读不到'
    })).toEqual({ ok: true, status: 'gate_failed' })
    expect(pickEnqueued).toBe(0)
  })

  it('无 payload / gate-accept / 旧队列残留任务一律 no-op：不签 pass、不叫醒', async () => {
    const { database, store, state } = seeded()
    pooled(store, state, 'm-leaky')
    const port = jobPortOf(store)
    const passAfter = (): number => Number((database.prepare('select count(*) as n from we_media_candidate_pick_pass').get() as { n: number }).n)
    const calls: unknown[] = []
    const wake = async (input: unknown) => { calls.push(input); return { ok: true as const, botId: 'snake-bot', attempts: 1 } }
    const log = fakeLog()
    await runCandidatePickJob({ log: log.log, jobRunId: 'legacy-none' }, { port, wake: wake as never })
    await runCandidatePickJob({ log: log.log, jobRunId: 'legacy-gate' }, { port, wake: wake as never }, { trigger: 'gate-accept' })
    await runCandidatePickJob({ log: log.log, jobRunId: 'legacy-bad' }, { port, wake: wake as never }, { trigger: 'auto' })
    expect(passAfter()).toBe(0)
    expect(calls).toHaveLength(0)
    expect(log.entries.some((entry) => entry.message.includes('ignored'))).toBe(true)
  })

  it('双入口并发同点：两请求各自 handed 入队，两个 user-button job 复用同一 pass/同一 user:<createdAt> 幂等键，宿主去重只叫醒一次', async () => {
    const { database, store, state } = seeded()
    pooled(store, state, 'm')
    const port = jobPortOf(store)
    let enqueued = 0
    const requestPort = { ...port, enqueuePick: async (payload?: unknown) => { enqueued += 1; expect(payload).toEqual({ trigger: 'user-button' }) } }
    const request = createCandidatePickRequest({ port: requestPort })
    await expect(request()).resolves.toEqual({ ok: true, code: 'handed' })
    await expect(request()).resolves.toEqual({ ok: true, code: 'handed' })
    expect(enqueued).toBe(2)
    const delivered: Array<{ idempotencyKey: string; text: string }> = []
    const seen = new Set<string>()
    const wake = async (input: { idempotencyKey: string; text: string }) => {
      if (!seen.has(input.idempotencyKey)) {
        seen.add(input.idempotencyKey)
        delivered.push({ idempotencyKey: input.idempotencyKey, text: input.text })
      }
      return { ok: true as const, botId: 'snake-bot', attempts: 1 }
    }
    const log = fakeLog()
    await runCandidatePickJob({ log: log.log, jobRunId: 'dual-1' }, { port, wake: wake as never }, { trigger: 'user-button' })
    await runCandidatePickJob({ log: log.log, jobRunId: 'dual-2' }, { port, wake: wake as never }, { trigger: 'user-button' })
    expect(delivered).toHaveLength(1)
    const row = database.prepare('select pass, created_at, "trigger" as trigger from we_media_candidate_pick_pass').get() as { pass: string; created_at: number; trigger: string }
    expect(row.trigger).toBe('user-button')
    expect(delivered[0]!.idempotencyKey).toBe(`we-media.candidate-pick:user:${String(row.created_at)}`)
    expect(delivered[0]!.text).toContain(`pickPass：${row.pass}`)
    expect(Number((database.prepare('select count(*) as n from we_media_candidate_pick_pass').get() as { n: number }).n)).toBe(1)
    // 已有 user-button 未用 pass：任一入口再点都是 busy，不再入队。
    await expect(request()).resolves.toEqual({ ok: false, code: 'busy' })
    expect(enqueued).toBe(2)
  })
})
