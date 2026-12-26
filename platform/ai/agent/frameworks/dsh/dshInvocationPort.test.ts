import { describe, expect, it, vi } from 'vitest'

import { createDshInvocationPort, type DshFreshPartEvent, type DshInvocationTransport } from './dshInvocationPort'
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

describe('队列每一跳（2026-12-13 真机：ask 卡在 port 这一跳，日志里分不出是排队还是没发出去）', () => {
  it('排队有上限：前一笔不回来时，后一笔按 dsh-queue-timeout 具名失败，不等满预算', async () => {
    // 第一笔永远不回来（宿主不应答）。
    const postMessage = vi.fn(async () => await new Promise<never>(() => undefined))
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    const port = createDshInvocationPort({
      transport: transport({ postMessage }), queueWaitMs: 20, sleep: async () => undefined,
      log: (event, fields) => { logs.push({ event, fields }) }
    })
    void port.invoke({ botId: 'zodiac-snake', idempotencyKey: 'post-a', text: 'x', timeoutMs: 5_000 })
    const begin = Date.now()
    const second = await port.invoke({ botId: 'zodiac-snake', idempotencyKey: 'post-b', text: 'y', timeoutMs: 5_000 })
    const waited = Date.now() - begin
    expect(second.outcome.state).toBe('failed')
    expect((second.outcome as { code?: string }).code).toBe('dsh-queue-timeout')
    // 关键：**不等满 5 秒预算**（红证：把上限去掉，这里会等满 5 秒）。
    expect(waited).toBeLessThan(1_000)
    // 四态日志能按单串起来。
    const events = logs.map((entry) => entry.event)
    expect(events).toContain('dsh-invocation-queued')
    expect(events).toContain('dsh-invocation-dequeued')
    expect(logs.some((entry) => entry.fields.key === 'post-b')).toBe(true)
  })

  it('放弃的排队位不会在轮到时真的发出去（取消，不占同一个 bot）', async () => {
    let release: (() => void) | undefined
    const postMessage = vi.fn(async () => await new Promise<never>((resolve) => { release = () => resolve(undefined as never) }))
    const port = createDshInvocationPort({ transport: transport({ postMessage }), queueWaitMs: 10, sleep: async () => undefined })
    void port.invoke({ botId: 'zodiac-snake', idempotencyKey: 'post-a', text: 'x', timeoutMs: 5_000 })
    const second = await port.invoke({ botId: 'zodiac-snake', idempotencyKey: 'post-b', text: 'y', timeoutMs: 5_000 })
    expect((second.outcome as { code?: string }).code).toBe('dsh-queue-timeout')
    release?.()
    await new Promise((resolve) => setTimeout(resolve, 10))
    // 只有第一笔真发出去过；被放弃的那一笔到点也不许补发。
    expect(postMessage).toHaveBeenCalledTimes(1)
  })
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
    let tick = 0
    const port = createDshInvocationPort({
      // 有进度（真的跑了）→ 到点才判 timeout；「从未开始」是另一个码，见 2026-12-08 的那组用例。
      transport: transport({
        readRun: async () => run({ status: 'running', output: { text: '半截' } }),
        readProgress: async () => ({ events: 1, usage: tick++ })
      }),
      now: () => clock,
      sleep: async (ms) => { clock += ms }
    })
    const result = await port.invoke({ botId: 'zodiac-rabbit', idempotencyKey: 'k', text: 'x', timeoutMs: 3_000, pollMs: 1_000 })
    expect(result.outcome).toEqual({ state: 'timeout', runId: 'run-1', code: 'dsh-run-timeout' })
    expect(result.outcome).not.toHaveProperty('text')
  })

  /**
   * 反向（用户 2026-12-08：一条运行卡在 running 47 分钟，第二问永远 inflight）：
   * `readRun` 挂住不返回时，循环过去只在**每圈返回之后**才看 deadline，于是永远走不到判断。
   * 判据：每一次读都被压上限，到点必须收尾成 timeout，绝不允许整条运行永远不结束。
   */
  it('still settles when a poll read never comes back', async () => {
    let clock = 0
    const port = createDshInvocationPort({
      transport: transport({
        postMessage: async () => ({ status: 202, runId: 'run-1', replayed: false, snapshot: run() }),
        // 永不 resolve：宿主那边挂起的样子。
        readRun: () => new Promise<never>(() => undefined),
        // 已经有过进度：这一档是「跑起来后卡住」，判 timeout（不是 not-started）。
        readProgress: async () => ({ events: 1, usage: 1 })
      }),
      now: () => clock,
      sleep: async (ms) => { clock += ms }
    })
    const result = await port.invoke({ botId: 'zodiac-rooster', idempotencyKey: 'k', text: 'x', timeoutMs: 3_000, pollMs: 1_000 })
    expect(result.outcome).toMatchObject({ state: 'timeout' })
  })

  /**
   * 反向（用户 2026-12-08 05:2x：冷启动时消息没送进去，47 分钟卡在 running）。
   *
   * `postMessage` 是整条链路里**唯一没有上限**的一跳：之前只给「每次读」压了上限，
   * 发送本身仍是裸 await。宿主收下连接却永不应答时，`invoke` 永远不返回、io 永远 `inflight`。
   * 判据：发送到点必须收尾成具名失败，绝不允许整条运行停在「正在解析」。
   */
  it('settles as dsh-send-timeout when the send hop never comes back', async () => {
    const port = createDshInvocationPort({
      transport: transport({ postMessage: () => new Promise<never>(() => undefined) })
    })
    const result = await port.invoke({ botId: 'session-rooster', idempotencyKey: 'k', text: 'x', timeoutMs: 20 })
    expect(result.outcome).toMatchObject({ state: 'failed', code: 'dsh-send-timeout' })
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

  it('does not forward allowedTools to the host bridge（DSH 没有 per-run 工具策略）', async () => {
    const postMessage = vi.fn(async (_input: Record<string, unknown>) => ({
      status: 200, runId: 'run-1', replayed: false,
      snapshot: run({ status: 'completed', output: { text: 'ok' } })
    }))
    const port = createDshInvocationPort({ transport: transport({ postMessage }) })

    await port.invoke({
      botId: 'zodiac-monkey', idempotencyKey: 'k', text: 'x', timeoutMs: 1_000,
      allowedTools: ['web_fetch', 'web_search']
    })

    // 端口收了名单只是为了调用方类型兼容；桥的 send 只认 sessionId/text/requestId。
    expect(postMessage.mock.calls[0]?.[0] ?? {}).not.toHaveProperty('allowedTools')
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

  it('opens a clean part and sends the next turn to that session', async () => {
    const postMessage = vi.fn(async () => ({
      status: 200, runId: 'run-1', replayed: false, snapshot: run({ status: 'completed', output: { text: '解读' } })
    }))
    const startFreshPart = vi.fn(async () => ({ ok: true as const, sessionId: 'session-fresh' }))
    const events: DshFreshPartEvent[] = []
    const port = createDshInvocationPort({
      transport: transport({ postMessage, startFreshPart }),
      onFreshPart: (event) => events.push(event)
    })

    const started = await port.startFreshPart({ botId: 'session-monkey' })
    if (started.state !== 'started') throw new Error('expected a fresh part')
    expect(started).toEqual({ state: 'started', sessionId: 'session-fresh' })

    await port.invoke({
      botId: 'session-monkey', sessionId: started.sessionId,
      idempotencyKey: 'analysis:run-1:1', text: '任务', timeoutMs: 1_000
    })
    // 判据：开出来的 part 就是这一跑发往的会话；不传 sessionId 就落回 bot 的当前 part（旧行为）。
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'session-fresh' }))
    expect(events).toEqual([{ botId: 'session-monkey', state: 'started', sessionId: 'session-fresh' }])
  })

  it('queues behind the active run and opens the fresh part after it finishes（不再忙即退回旧 part）', async () => {
    let release: (() => void) | undefined
    let markStarted: (() => void) | undefined
    const started = new Promise<void>((resolve) => { markStarted = resolve })
    const postMessage = vi.fn(async () => {
      markStarted?.()
      await new Promise<void>((resolve) => { release = resolve })
      return { status: 200, runId: 'run-1', replayed: false, snapshot: run({ status: 'completed', output: { text: '旧 part 的答案' } }) }
    })
    const startFreshPart = vi.fn(async () => ({ ok: true as const, sessionId: 'session-fresh' }))
    const events: DshFreshPartEvent[] = []
    const port = createDshInvocationPort({
      transport: transport({ postMessage, startFreshPart }),
      onFreshPart: (event) => events.push(event),
      sleep: async () => undefined
    })

    const running = port.invoke({ botId: 'session-monkey', idempotencyKey: 'k1', text: '第一条', timeoutMs: 5_000 })
    await started
    const pending = port.startFreshPart({ botId: 'session-monkey' })
    // 当前轮还没结束：换段请求排队等待，不抢跑、不立刻判忙。
    expect(startFreshPart).not.toHaveBeenCalled()
    release?.()
    expect((await running).outcome).toMatchObject({ state: 'completed', text: '旧 part 的答案' })
    await expect(pending).resolves.toEqual({ state: 'started', sessionId: 'session-fresh' })
    expect(startFreshPart).toHaveBeenCalledTimes(1)
    expect(events).toEqual([{ botId: 'session-monkey', state: 'started', sessionId: 'session-fresh' }])
  })

  it('bridge busy is not a failure: wait for the current turn to end, then switch and use the new part', async () => {
    let busyCalls = 0
    const startFreshPart = vi.fn(async () => {
      busyCalls += 1
      return busyCalls === 1
        ? { ok: false as const, code: 'bot/refused', message: 'Wait for the current turn to finish before starting a new part' }
        : { ok: true as const, sessionId: 'session-fresh' }
    })
    let clock = 0
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    const port = createDshInvocationPort({
      transport: transport({ startFreshPart }),
      now: () => clock,
      sleep: async (ms) => { clock += ms },
      log: (event, fields) => logs.push({ event, fields })
    })

    const outcome = await port.startFreshPart({ botId: 'session-monkey' })

    expect(outcome).toEqual({ state: 'started', sessionId: 'session-fresh' })
    expect(startFreshPart).toHaveBeenCalledTimes(2)
    expect(logs.some((line) => line.event === 'dsh-new-part-busy-wait')).toBe(true)
  })

  it('busy held to the wait limit returns dsh-part-busy (the caller must not fall back to the old part)', async () => {
    const startFreshPart = vi.fn(async () => ({
      ok: false as const, code: 'bot/refused', message: 'Wait for the current turn to finish before starting a new part'
    }))
    let clock = 0
    const port = createDshInvocationPort({
      transport: transport({ startFreshPart }),
      now: () => clock,
      sleep: async (ms) => { clock += ms },
      freshPartBusyWaitMs: 3_000
    })

    const outcome = await port.startFreshPart({ botId: 'session-monkey' })

    expect(outcome).toEqual({
      state: 'not-started', code: 'dsh-part-busy',
      detail: 'Wait for the current turn to finish before starting a new part'
    })
    expect(clock).toBeGreaterThanOrEqual(3_000)
  })

  it('opening the part throws → logs dsh-new-part-failed with the code (no silent success)', async () => {
    const startFreshPart = vi.fn(async () => { throw new Error('socket hang up') })
    const events: DshFreshPartEvent[] = []
    const port = createDshInvocationPort({
      transport: transport({ startFreshPart }),
      onFreshPart: (event) => events.push(event),
      sleep: async () => undefined
    })

    const outcome = await port.startFreshPart({ botId: 'session-monkey' })

    expect(outcome).toEqual({ state: 'not-started', code: 'dsh-new-part-failed', detail: 'socket hang up' })
    expect(events).toEqual([{ botId: 'session-monkey', state: 'not-started', code: 'dsh-new-part-failed', detail: 'socket hang up' }])
  })

  it('reports dsh-new-part-unsupported when the transport has no such capability', async () => {
    const port = createDshInvocationPort({ transport: transport() })
    await expect(port.startFreshPart({ botId: 'session-monkey' }))
      .resolves.toEqual({ state: 'not-started', code: 'dsh-new-part-unsupported' })
  })
})

describe('进度信号接上后，120s 不再是任何一轮的绝对上限（2026-12-08）', () => {
  it('transport 有 readProgress 且持续增长 → 40 秒正常轮次不被 idle 闸切掉', async () => {
    let clock = 0
    let reads = 0
    const transport = {
      postMessage: async () => ({ status: 202, runId: 'r1', replayed: false }),
      readRun: async () => ({ runId: 'r1', status: reads >= 20 ? ('completed' as const) : ('running' as const), output: { text: 'ok' } }),
      readProgress: async () => ({ events: 1, usage: reads })
    }
    const port = createDshInvocationPort({
      transport: transport as never,
      now: () => clock,
      sleep: async (ms: number) => { clock += ms; reads += 1 }
    })
    const result = await port.invoke({ botId: 'session-x', idempotencyKey: 'k', text: 'hi', timeoutMs: 300_000, pollMs: 1_000 })
    expect(result.outcome.state).toBe('completed')
    expect(clock).toBeGreaterThan(10_000)
  })

  it('steps/tokens 推进也算进展（events/usage 不变）→ 不会误判 dsh-run-not-started', async () => {
    // 2026-12-26 真机：长推理/工具调用期间没有 bot 正文（events/usage 不变），
    // 但 DSH run-stats 的 steps/tokens 在 step 结算时推进；看门狗必须认这两个信号。
    let clock = 0
    const transport = {
      postMessage: async () => ({ status: 202, runId: 'r1', replayed: false }),
      readRun: async () => ({ runId: 'r1', status: clock >= 130_000 ? ('completed' as const) : ('running' as const), output: { text: 'ok' } }),
      readProgress: async () => ({ events: 0, usage: 0, steps: clock >= 50_000 ? 1 : 0, tokens: clock >= 50_000 ? 100 : 0 })
    }
    const port = createDshInvocationPort({
      transport: transport as never,
      now: () => clock,
      sleep: async (ms: number) => { clock += ms }
    })
    const result = await port.invoke({ botId: 'session-x', idempotencyKey: 'k', text: 'hi', timeoutMs: 300_000, pollMs: 2_000 })
    expect(result.outcome.state).toBe('completed')
    expect(clock).toBeGreaterThanOrEqual(130_000)
  })

  it('transport 没有 readProgress（现状缺口）→ 零进展时落 dsh-run-not-started，而不是 timeout', async () => {
    let clock = 0
    const transport = {
      postMessage: async () => ({ status: 202, runId: 'r1', replayed: false }),
      readRun: async () => ({ runId: 'r1', status: 'running' as const })
    }
    const port = createDshInvocationPort({
      transport: transport as never,
      now: () => clock,
      sleep: async (ms: number) => { clock += ms }
    })
    const result = await port.invoke({ botId: 'session-x', idempotencyKey: 'k', text: 'hi', timeoutMs: 300_000, pollMs: 5_000 })
    expect(result.outcome).toMatchObject({ state: 'failed', code: 'dsh-run-not-started' })
  })
})
