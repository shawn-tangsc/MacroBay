import { afterEach, describe, expect, it } from 'vitest'

import type { CandidateJobPort } from './candidateJobPorts'
import { setCandidateJobPort } from './candidateJobPorts'
import { createCandidatePickRequest } from './candidatePickRequest'

function portOf(overrides: Partial<CandidateJobPort> = {}): Readonly<{
  port: CandidateJobPort
  enqueued: unknown[]
}> {
  const enqueued: unknown[] = []
  const port: CandidateJobPort = {
    enqueueGate: async () => undefined,
    enqueuePick: async (payload) => { enqueued.push(payload) },
    hasInFlightGate: () => false,
    hasPendingGate: () => false,
    claimNextGate: () => null,
    failGate: () => false,
    sweepGateTimeouts: () => 0,
    expireCandidates: () => 0,
    issuePickPass: () => ({ pass: 'p', createdAt: 1, expiresAt: 2, reused: false, wakeOwner: true, wakeId: 1 }),
    pickableCounts: () => ({ material: 1, view: 1 }),
    pickableMainCounts: () => ({ material: 1, view: 1 }),
    activePickPass: () => undefined,
    invalidatePickPass: () => false,
    ...overrides
  }
  return { port, enqueued }
}

afterEach(() => { setCandidateJobPort(undefined) })

describe('生成帖子按钮的候选挑选请求（§9.8：只发 user-button，不签 pass 不调 wake）', () => {
  it('端口未接线 → not-wired，不入队', async () => {
    setCandidateJobPort(undefined)
    await expect(createCandidatePickRequest()()).resolves.toMatchObject({ ok: false, code: 'not-wired' })
  })

  it('读可作主内容数抛错 → unreadable（读不到不是空），不入队', async () => {
    const { port, enqueued } = portOf({ pickableMainCounts: () => { throw new Error('db off') } })
    await expect(createCandidatePickRequest({ port })()).resolves.toMatchObject({ ok: false, code: 'unreadable' })
    expect(enqueued).toEqual([])
  })

  it('两池主内容数为 0 → empty，不入队不签 pass', async () => {
    const { port, enqueued } = portOf({ pickableMainCounts: () => ({ material: 0, view: 0 }) })
    await expect(createCandidatePickRequest({ port })()).resolves.toEqual({ ok: false, code: 'empty' })
    expect(enqueued).toEqual([])
  })

  it('已有 user-button 在途 pass → busy，不入队重复叫醒', async () => {
    const { port, enqueued } = portOf({
      activePickPass: () => ({ pass: 'pick-live', trigger: 'user-button', createdAt: 1, expiresAt: 9_999 })
    })
    await expect(createCandidatePickRequest({ port })()).resolves.toEqual({ ok: false, code: 'busy' })
    expect(enqueued).toEqual([])
  })

  it('初读 accept 留下的 gate-accept pass 不算用户在途：有主内容 → 入队 {trigger:user-button} → handed', async () => {
    const { port, enqueued } = portOf({
      activePickPass: () => ({ pass: 'pick-gate', trigger: 'gate-accept', createdAt: 1, expiresAt: 9_999 })
    })
    await expect(createCandidatePickRequest({ port })()).resolves.toEqual({ ok: true, code: 'handed' })
    expect(enqueued).toEqual([{ trigger: 'user-button' }])
  })

  it('入队抛错 → failed', async () => {
    const { port } = portOf({ enqueuePick: async () => { throw new Error('enqueue-down') } })
    await expect(createCandidatePickRequest({ port })()).resolves.toMatchObject({ ok: false, code: 'failed', detail: 'enqueue-down' })
  })
})
