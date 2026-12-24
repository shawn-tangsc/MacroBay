import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  isRendererDashboardReadSettledMessage,
  markRendererFirstReadSettled,
  resetRendererFirstReadForTests,
  waitForRendererFirstRead
} from './rendererFirstRead'

const settle = (phase: string, extra: Record<string, unknown> = {}): string => JSON.stringify({
  marker: 'MI_DASHBOARD_READ_TRACE', card: 'ust-rates', phase, gate: 'open', attempt: 0, sinceMountMs: 0,
  at: '2026-12-24T21:05:44.762Z', ...extra
})

describe('rendererFirstRead: 首屏读落定信号', () => {
  afterEach(() => { vi.useRealTimers(); resetRendererFirstReadForTests() })

  it('只认看板读 trace 的 read-settle 行；mount / read-start / 普通日志都不算', () => {
    expect(isRendererDashboardReadSettledMessage(settle('read-settle', { ok: true, reason: 'available', durationMs: 48 }))).toBe(true)
    expect(isRendererDashboardReadSettledMessage(settle('read-settle', { ok: false, reason: 'card-deadline' }))).toBe(true)
    expect(isRendererDashboardReadSettledMessage(settle('read-start'))).toBe(false)
    expect(isRendererDashboardReadSettledMessage(settle('mount'))).toBe(false)
    expect(isRendererDashboardReadSettledMessage('[boot.mark.renderer] {"mark":"first-frame"}')).toBe(false)
    expect(isRendererDashboardReadSettledMessage('MI_DASHBOARD_READ_TRACE 不是 JSON')).toBe(false)
  })

  it('未落定时等待超时返回 timeout；落定后立刻 reached 且重复落定无副作用', async () => {
    vi.useFakeTimers()
    const pending = waitForRendererFirstRead({ timeoutMs: 1_000 })
    vi.advanceTimersByTime(1_000)
    await expect(pending).resolves.toBe('timeout')

    const waiting = waitForRendererFirstRead({ timeoutMs: 1_000 })
    markRendererFirstReadSettled()
    await expect(waiting).resolves.toBe('reached')
    markRendererFirstReadSettled()
    await expect(waitForRendererFirstRead({ timeoutMs: 1_000 })).resolves.toBe('reached')
  })
})
