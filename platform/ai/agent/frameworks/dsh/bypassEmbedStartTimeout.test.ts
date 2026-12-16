import { describe, expect, it } from 'vitest'

import { decideStartTimeoutVerdict, lateStartDeadline, START_STALL_GRACE_MS } from './bypassEmbedStartTimeout'

/**
 * 2026-12-16 真机那条判据：定时器迟到时，「超时」不是子进程的证据。
 *
 * 数字直接取自那天的 app.log：30 秒的定时器在主线程卡了 232 秒之后才跑，子进程已经活了 234 秒，
 * 地址就在管道里等着被读。
 */
describe('启动超时判据：迟到的定时器不算证据', () => {
  it('迟到的定时器 → late（不许杀）；真实机上 overshoot 约 202 秒', () => {
    const verdict = decideStartTimeoutVerdict({ startedAt: 0, dueAt: 30, now: 232_000, startTimeoutMs: 30 })
    expect(verdict).toEqual({ kind: 'late', overshootMs: 231_970, waitedMs: 232_000 })
  })

  it('按时触发、等满整段仍无地址 → expired（这一代确实没起来）', () => {
    expect(decideStartTimeoutVerdict({ startedAt: 0, dueAt: 30, now: 30, startTimeoutMs: 30 })).toEqual({ kind: 'expired' })
    // 迟到量在正常噪声里（毫秒级）也算按时：那不是卡顿。
    expect(decideStartTimeoutVerdict({ startedAt: 0, dueAt: 30, now: 134, startTimeoutMs: 30 })).toEqual({ kind: 'expired' })
  })

  it('卡顿拖过总上界（超时 + 宽限）之后 → expired，交给人/自动拉起', () => {
    const tooLate = 30 + START_STALL_GRACE_MS
    expect(decideStartTimeoutVerdict({ startedAt: 0, dueAt: 30, now: tooLate, startTimeoutMs: 30 })).toEqual({ kind: 'expired' })
    expect(lateStartDeadline(0, 30)).toBe(tooLate)
  })
})
