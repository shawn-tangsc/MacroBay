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
    candidateId: id, sessionId: `sess-${key}`, outcome: 'accept', score: { audience: 3, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 }, canWrite: 'writable', validityKind: 'none', reason: '可写'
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
    const row = database.prepare('select rowid as rowid, * from we_media_candidate_pick_pass where pass = ?').get(pass) as Record<string, unknown>
    expect(row).toMatchObject({ used_at: null, trigger: 'user-button' })
    expect(calls[0]!.idempotencyKey).toBe(`we-media.candidate-pick:user:${String(row.rowid)}`)
    expect(Number(row.expires_at)).toBe(Number(row.created_at) + 30 * 60_000)
    // pass 不上日志（metadata 与文本都不带）。
    expect(JSON.stringify(log.entries)).not.toContain(pass)
    // 已有 user-button 在途 pass：第二个 job 的 claim 返回 wakeOwner=false → no-op，不再次 wake、不 invalidate。
    await runCandidatePickJob({ log: log.log, jobRunId: 'pick-run-2' }, { port, wake: wake as never }, { trigger: 'user-button' })
    expect(calls).toHaveLength(1)
    expect(log.entries.some((entry) => entry.message.includes('already claimed'))).toBe(true)
    expect(store.activePickPass()).toMatchObject({ pass, trigger: 'user-button' })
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
    // 旧 pass 已作废：拿它挑选得 pass-used，不消耗候选。
    expect(store.pickCandidates({ pickPass: pass.pass, primaryMaterialId: material }))
      .toMatchObject({ ok: false, reason: 'pass-used' })
    // 下次点击：不再 busy → 重新入队 handed。
    await expect(createCandidatePickRequest({ port })()).resolves.toEqual({ ok: true, code: 'handed' })
    // 同一 now 下重签：rowid 单调递增 → 新 pass、新唤醒键（不靠 createdAt 区分）。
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
    expect(wakes[1]!.idempotencyKey).toMatch(/^we-media\.candidate-pick:user:\d+$/u)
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
      candidateId: accepted, sessionId: 'sess-accept', outcome: 'accept', score: { audience: 3, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 },
      canWrite: 'writable', validityKind: 'none', reason: '可写'
    })).toEqual({ ok: true, status: 'pooled' })
    expect(pickEnqueued).toBe(0)
    const rejected = make('reject')
    expect(port.decideCandidate({
      candidateId: rejected, sessionId: 'sess-reject', outcome: 'reject', score: { audience: 3, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 },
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

  it('双入口并发同点：两请求各自 handed 入队，两个 user-button job 中只有 wakeOwner 叫醒一次，另一 job no-op、只有一条 pass', async () => {
    const { database, store, state } = seeded()
    pooled(store, state, 'm')
    const port = jobPortOf(store)
    let enqueued = 0
    const requestPort = { ...port, enqueuePick: async (payload?: unknown) => { enqueued += 1; expect(payload).toEqual({ trigger: 'user-button' }) } }
    const request = createCandidatePickRequest({ port: requestPort })
    await expect(request()).resolves.toEqual({ ok: true, code: 'handed' })
    await expect(request()).resolves.toEqual({ ok: true, code: 'handed' })
    expect(enqueued).toBe(2)
    const wakeCalls: Array<{ idempotencyKey: string; text: string }> = []
    const wake = async (input: { idempotencyKey: string; text: string }) => {
      wakeCalls.push({ idempotencyKey: input.idempotencyKey, text: input.text })
      return { ok: true as const, botId: 'snake-bot', attempts: 1 }
    }
    const log = fakeLog()
    await runCandidatePickJob({ log: log.log, jobRunId: 'dual-1' }, { port, wake: wake as never }, { trigger: 'user-button' })
    await runCandidatePickJob({ log: log.log, jobRunId: 'dual-2' }, { port, wake: wake as never }, { trigger: 'user-button' })
    expect(wakeCalls).toHaveLength(1)
    expect(log.entries.some((entry) => entry.message.includes('already claimed'))).toBe(true)
    const row = database.prepare('select rowid as rowid, pass, "trigger" as trigger from we_media_candidate_pick_pass').get() as { rowid: number; pass: string; trigger: string }
    expect(row.trigger).toBe('user-button')
    expect(wakeCalls[0]!.idempotencyKey).toBe(`we-media.candidate-pick:user:${String(row.rowid)}`)
    expect(wakeCalls[0]!.text).toContain(`pickPass：${row.pass}`)
    expect(Number((database.prepare('select count(*) as n from we_media_candidate_pick_pass').get() as { n: number }).n)).toBe(1)
    // 已有 user-button 未用 pass：任一入口再点都是 busy，不再入队。
    await expect(request()).resolves.toEqual({ ok: false, code: 'busy' })
    expect(enqueued).toBe(2)
  })

  it('两个 user-button job 并发：claim 只给一个 wakeOwner，另一个 no-op；只一次 wake、一条 pass，pass 仍可用来挑选', async () => {
    const { database, store, state } = seeded()
    const material = pooled(store, state, 'm-concurrent')
    const port = jobPortOf(store)
    const log = fakeLog()
    let wakeCalls = 0
    let release!: () => void
    const gate = new Promise<void>((done) => { release = done })
    const wake = async () => {
      wakeCalls += 1
      await gate
      return { ok: true as const, botId: 'snake-bot', attempts: 1 }
    }
    const first = runCandidatePickJob({ log: log.log, jobRunId: 'concurrent-1' }, { port, wake: wake as never }, { trigger: 'user-button' })
    const second = runCandidatePickJob({ log: log.log, jobRunId: 'concurrent-2' }, { port, wake: wake as never }, { trigger: 'user-button' })
    release()
    await Promise.all([first, second])
    expect(wakeCalls).toBe(1)
    expect(log.entries.some((entry) => entry.message.includes('already claimed'))).toBe(true)
    const rows = database.prepare('select rowid as rowid, pass, used_at from we_media_candidate_pick_pass').all() as unknown as Array<{ rowid: number; pass: string; used_at: number | null }>
    expect(rows).toHaveLength(1)
    expect(rows[0]!.used_at).toBeNull()
    expect(store.pickCandidates({ pickPass: rows[0]!.pass, primaryMaterialId: material }).ok).toBe(true)
  })

  it('旧 gate-accept pass：user-button job claim 时升为 user-button 并成为唯一 wakeOwner；第二个并发 job no-op', async () => {
    const { database, store, state } = seeded()
    pooled(store, state, 'm-gate-pass')
    const gatePass = store.issuePickPass('gate-accept')
    expect(store.activePickPass()).toMatchObject({ pass: gatePass.pass, trigger: 'gate-accept' })
    const port = jobPortOf(store)
    const log = fakeLog()
    const wakeCalls: Array<{ idempotencyKey: string; text: string }> = []
    const wake = async (input: { idempotencyKey: string; text: string }) => {
      wakeCalls.push(input)
      return { ok: true as const, botId: 'snake-bot', attempts: 1 }
    }
    await runCandidatePickJob({ log: log.log, jobRunId: 'upgrade-1' }, { port, wake: wake as never }, { trigger: 'user-button' })
    await runCandidatePickJob({ log: log.log, jobRunId: 'upgrade-2' }, { port, wake: wake as never }, { trigger: 'user-button' })
    expect(wakeCalls).toHaveLength(1)
    const row = database.prepare('select rowid as rowid, pass, "trigger" as trigger, used_at from we_media_candidate_pick_pass where pass = ?').get(gatePass.pass) as { rowid: number; trigger: string; used_at: number | null }
    expect(row).toMatchObject({ trigger: 'user-button', used_at: null })
    expect(wakeCalls[0]!.idempotencyKey).toBe(`we-media.candidate-pick:user:${String(row.rowid)}`)
    expect(wakeCalls[0]!.text).toContain(`pickPass：${gatePass.pass}`)
  })
})
