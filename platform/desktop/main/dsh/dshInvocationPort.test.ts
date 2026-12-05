import { describe, expect, it, vi } from 'vitest'

import { createDshInvocationPort, type DshInvocationTransport } from './dshInvocationPort'
import type { DshRunSnapshot } from './dshInvocationOutcome'

/**
 * 端口本体的四条自保证（用户 2026-12-05 21:56「继续做呀」）：
 * 串行、幂等透出、watchdog、失败映射只一处。
 */
const run = (overrides: Partial<DshRunSnapshot> = {}): DshRunSnapshot => ({
  runId: 'run-1', status: 'running', output: null, error: null, ...overrides
})

const transport = (overrides: Partial<DshInvocationTransport> = {}): DshInvocationTransport => ({
  postMessage: vi.fn(async () => ({ status: 202, runId: 'run-1', replayed: false, snapshot: run() })),
  readRun: vi.fn(async () => run({ status: 'completed', output: { text: '六块正文' } })),
  ...overrides
})

describe('DSH 调用端口', () => {
  it('returns the text of a 200-already-terminal run without waiting', async () => {
    const postMessage = vi.fn(async () => ({
      status: 200, runId: 'run-1', replayed: false, snapshot: run({ status: 'completed', output: { text: '完成' } })
    }))
    const port = createDshInvocationPort({ transport: transport({ postMessage }) })
    await expect(port.invoke({ botId: 'zodiac-rabbit', idempotencyKey: 'briefing:2026-12-05:default:zh-CN', text: '事实包', timeoutMs: 1_000 }))
      .resolves.toMatchObject({ outcome: { state: 'completed', text: '完成' }, replayed: false })
  })

  it('polls a 202 run to its terminal state, and passes the idempotency key through', async () => {
    const postMessage = vi.fn(async () => ({ status: 202, runId: 'run-1', replayed: true, snapshot: run() }))
    const readRun = vi.fn()
      .mockResolvedValueOnce(run())
      .mockResolvedValueOnce(run({ status: 'completed', output: { text: '第二轮拿到' } }))
    const port = createDshInvocationPort({ transport: transport({ postMessage, readRun }), sleep: async () => undefined })
    const result = await port.invoke({ botId: 'zodiac-rabbit', idempotencyKey: 'briefing:2026-12-05:default:zh-CN', text: 'x', timeoutMs: 10_000 })
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: 'briefing:2026-12-05:default:zh-CN' }))
    expect(result).toMatchObject({ outcome: { state: 'completed', text: '第二轮拿到' }, replayed: true })
  })

  it('times out on the business deadline and never returns a half answer', async () => {
    // 一直 running：到点判 timeout，且结果里没有 text 字段（半截正文不可能被当结果）。
    let clock = 0
    const port = createDshInvocationPort({
      transport: transport({ readRun: async () => run({ status: 'running', output: { text: '半截' } }) }),
      now: () => clock,
      sleep: async (ms) => { clock += ms }
    })
    const result = await port.invoke({ botId: 'zodiac-rabbit', idempotencyKey: 'k', text: 'x', timeoutMs: 3_000, pollMs: 1_000 })
    expect(result.outcome).toEqual({ state: 'timeout', runId: 'run-1', code: 'dsh-run-timeout' })
    expect(result.outcome).not.toHaveProperty('text')
  })

  it('runs one turn per bot at a time: the second call waits for the first', async () => {
    const order: string[] = []
    let releaseFirst: (() => void) | undefined
    const postMessage = vi.fn(async (input: { text: string }) => {
      order.push(`start:${input.text}`)
      if (input.text === 'A') await new Promise<void>((resolve) => { releaseFirst = resolve })
      order.push(`posted:${input.text}`)
      return { status: 200, runId: `run-${input.text}`, replayed: false, snapshot: run({ runId: `run-${input.text}`, status: 'completed', output: { text: input.text } }) }
    })
    const port = createDshInvocationPort({ transport: transport({ postMessage }) })
    const first = port.invoke({ botId: 'zodiac-rabbit', idempotencyKey: 'a', text: 'A', timeoutMs: 5_000 })
    await Promise.resolve()
    const second = port.invoke({ botId: 'zodiac-rabbit', idempotencyKey: 'b', text: 'B', timeoutMs: 5_000 })
    await Promise.resolve()
    // A 还没放行：B 一步都不许开始。
    expect(order).toEqual(['start:A'])
    releaseFirst?.()
    await Promise.all([first, second])
    expect(order).toEqual(['start:A', 'posted:A', 'start:B', 'posted:B'])
  })

  it('fires the watchdog only after the idle window, and probes the run view before giving up', async () => {
    let clock = 0
    const readRun = vi.fn(async () => run({ status: 'running' }))
    const readProgress = vi.fn(async () => ({ events: 1, usage: 10 }))
    const port = createDshInvocationPort({
      transport: transport({ readRun, readProgress }),
      now: () => clock,
      sleep: async (ms) => { clock += ms },
      idleProbeMs: 120_000
    })
    const result = await port.invoke({ botId: 'zodiac-rabbit', idempotencyKey: 'k', text: 'x', timeoutMs: 600_000, pollMs: 30_000 })
    // 120 秒内没有进展 → 先查 run 视图（这次 readRun 就是探活），仍 running → 立刻判 timeout，
    // **不是**拖到 600 秒总超时才收工：watchdog 与总超时是两道防线。
    expect(readRun.mock.calls.length).toBeGreaterThan(0)
    expect(result.outcome).toMatchObject({ state: 'timeout', code: 'dsh-run-timeout' })
    expect(clock).toBeLessThan(300_000)
  })
})
