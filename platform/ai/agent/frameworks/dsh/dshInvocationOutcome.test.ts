import { describe, expect, it } from 'vitest'

import { dshOutcomeOf, dshQuotaErrorCodes, dshWatchdogPolicy, type DshRunSnapshot } from './dshInvocationOutcome'

/**
 * DSH 调用结果映射（架构师 2026-12-05 契约 0bf15be）。每条都对应一种真机情形：
 * 卡死、进程断、模型没钱、终态没内容、半截正文、等人审批。
 */
const run = (overrides: Partial<DshRunSnapshot> = {}): DshRunSnapshot => ({
  runId: 'run-1', status: 'running', output: null, error: null, ...overrides
})

describe('DSH 调用结果映射', () => {
  it('maps a still-running run to running, and to timeout only when the business deadline passed', () => {
    expect(dshOutcomeOf(run())).toEqual({ state: 'running', runId: 'run-1' })
    expect(dshOutcomeOf(run({ status: 'queued' }), { timedOut: true })).toEqual({ state: 'timeout', runId: 'run-1', code: 'dsh-run-timeout' })
  })

  it('maps a completed run to its text — and an empty text to a named failure, never to success', () => {
    expect(dshOutcomeOf(run({ status: 'completed', output: { text: '六块正文' } })))
      .toEqual({ state: 'completed', runId: 'run-1', text: '六块正文' })
    expect(dshOutcomeOf(run({ status: 'completed', output: { text: '   ' } })))
      .toMatchObject({ state: 'failed', code: 'dsh-empty-output' })
    // 半截正文不当结果（结构上就不该有，但真出现了要拒）。
    expect(dshOutcomeOf(run({ status: 'completed', output: { text: '半截', truncated: true } })))
      .toMatchObject({ state: 'failed', code: 'dsh-output-truncated', retryable: false })
  })

  it('makes a quota failure its own code and never retries it', () => {
    // 真实样本：ACCOUNT_QUOTA 402 Insufficient Balance（今天这条线撞过）。
    for (const code of dshQuotaErrorCodes) {
      const outcome = dshOutcomeOf(run({ status: 'failed', error: { code, message: 'Insufficient Balance' } }))
      expect(outcome, code).toMatchObject({ state: 'failed', code: 'dsh-model-quota', retryable: false })
      if (outcome.state !== 'failed') return
      expect(outcome.detail).toContain(code)
    }
    // 其它失败码照旧透传，不冒充额度。
    expect(dshOutcomeOf(run({ status: 'failed', error: { code: 'provider/boom' } })))
      .toMatchObject({ state: 'failed', code: 'dsh-run-failed', detail: 'provider/boom', retryable: true })
  })

  it('names a missing bot as its own failure instead of a generic run failure', () => {
    // 404 / bot/not-found 是路由与身份问题（真机：拿角色键当 bot id 就会这样），不是服务端坏了。
    for (const code of ['dsh-bot-not-found', 'bot/not-found']) {
      expect(dshOutcomeOf(run({ status: 'failed', error: { code } })), code)
        .toMatchObject({ state: 'failed', code: 'dsh-bot-not-found', retryable: false })
    }
    // 路径写错是另一码：真机 `/api/bot/...` 被 `segments[0] !== 'v1'` 拒成 404，别混成「bot 不存在」。
    for (const code of ['http-404', 'dsh-route-not-found']) {
      expect(dshOutcomeOf(run({ status: 'failed', error: { code } })), code)
        .toMatchObject({ state: 'failed', code: 'dsh-route-not-found', retryable: false })
    }
  })

  it('treats a host restart as the channel being gone, not as "this run was stopped"', () => {
    // runs.js:282 —— 宿主重启把在跑的 run 记成 stopped + api/host-restarted。
    expect(dshOutcomeOf(run({ status: 'stopped', error: { code: 'api/host-restarted', message: 'Host restarted' } })))
      .toMatchObject({ state: 'unavailable', code: 'dsh-unavailable' })
    expect(dshOutcomeOf(run({ status: 'stopped' })))
      .toMatchObject({ state: 'failed', code: 'dsh-run-stopped', retryable: true })
    // 视图读不到也是通道不可用，不是超时。
    expect(dshOutcomeOf(undefined)).toMatchObject({ state: 'unavailable', code: 'dsh-unavailable' })
  })

  it('surfaces a human approval wait as its own state, outside any timeout budget', () => {
    expect(dshOutcomeOf(run({ status: 'running', pendingAction: { kind: 'approval' } }), { timedOut: true }))
      .toEqual({ state: 'waiting-human', runId: 'run-1' })
  })

  it('pins the watchdog window and keeps it separate from the business deadline', () => {
    // 120 秒没有任何事件/usage 增长 → 先探一次 run 视图；总超时仍由业务给（日报 300–600s）。
    expect(dshWatchdogPolicy.idleProbeMs).toBe(120_000)
  })
})

describe('「从未开始」与「跑一半卡住」必须两个码（2026-12-08）', () => {
  const running = { runId: 'r1', status: 'running' as const }
  it('neverStarted → dsh-run-not-started（retryable），不是 dsh-run-timeout', () => {
    expect(dshOutcomeOf(running, { timedOut: true, neverStarted: true })).toMatchObject({
      state: 'failed', code: 'dsh-run-not-started', retryable: true
    })
  })
  it('有事件后卡住 → 仍是 timeout（重试白费的那一档）', () => {
    expect(dshOutcomeOf(running, { timedOut: true })).toMatchObject({ state: 'timeout', code: 'dsh-run-timeout' })
  })
})
