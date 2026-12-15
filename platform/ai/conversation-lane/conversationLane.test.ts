import { describe, expect, it } from 'vitest'

import { createConversationLane, type ConversationLaneLog } from './conversationLane'

/**
 * 同一会话的工作串行（2026-12-09 裁定 §H，2026-12-15 真库串台后落地）。
 *
 * 判据是**任务消息的先后**，不是「有没有调用 run」：两件工作同时请求时，后一件的第一个任务
 * 必须在前一件的最后一个之后；一次工作的四问之间不许插进别的工作。
 */
const tick = () => new Promise<void>((resolve) => { setTimeout(resolve, 1) })
const silentLane = () => createConversationLane({ log: () => undefined })

function manualTimers() {
  const entries: Array<{ run: () => void; cancelled: boolean }> = []
  return {
    schedule: (run: () => void) => {
      const entry = { run, cancelled: false }
      entries.push(entry)
      return { cancel: () => { entry.cancelled = true } }
    },
    fireLast: () => {
      const entry = entries.at(-1)
      if (entry !== undefined && !entry.cancelled) entry.run()
    }
  }
}

describe('会话车道：同会话串行', () => {
  it('L1 同会话两件工作同时请求：第二件的第一个任务在第一件的最后一个之后', async () => {
    const lane = silentLane()
    const order: string[] = []
    const first = lane.run({ laneKey: 'session-monkey', workKey: 'A' }, async () => {
      for (const step of [1, 2, 3, 4]) {
        await Promise.resolve()
        order.push(`A${step}`)
      }
      return 'A'
    })
    const second = lane.run({ laneKey: 'session-monkey', workKey: 'B' }, async () => {
      order.push('B1')
      return 'B'
    })

    const [a, b] = await Promise.all([first, second])

    expect(a.value).toBe('A')
    expect(b.value).toBe('B')
    expect(order).toEqual(['A1', 'A2', 'A3', 'A4', 'B1'])
  })

  it('L2 一次工作的四问连续：中间没有别的工作的任务消息', async () => {
    const lane = silentLane()
    const order: string[] = []
    const work = (name: string) => lane.run({ laneKey: 'session-monkey', workKey: name }, async () => {
      for (const step of [1, 2, 3, 4]) {
        await tick()
        order.push(`${name}${step}`)
      }
      return name
    })

    await Promise.all([work('A'), work('B'), work('C')])

    for (const name of ['A', 'B', 'C']) {
      const positions = order
        .map((entry, index) => (entry.startsWith(name) ? index : -1))
        .filter((index) => index >= 0)
      expect(positions).toHaveLength(4)
      expect(positions).toEqual([positions[0], positions[0] + 1, positions[0] + 2, positions[0] + 3])
    }
  })

  it('L3 不同会话并行：第二件在第一件结束前就开始', async () => {
    const lane = silentLane()
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    let firstSettled = false
    const first = lane.run({ laneKey: 'lane-a', workKey: 'A' }, async () => {
      await gate
      firstSettled = true
      return 'A'
    })

    const second = await lane.run({ laneKey: 'lane-b', workKey: 'B' }, async () => 'B')

    expect(second.value).toBe('B')
    expect(firstSettled).toBe(false)
    release?.()
    await first
  })
})

describe('会话车道：契约里的边角', () => {
  it('去重：同会话同 workKey 的第二次请求拿回同一个 promise，只占一个队位', async () => {
    const lane = silentLane()
    let runs = 0
    const task = async () => { runs += 1; return 'once' }
    const first = lane.run({ laneKey: 'session-monkey', workKey: 'same' }, task)
    const second = lane.run({ laneKey: 'session-monkey', workKey: 'same' }, task)

    expect(second).toBe(first)
    await first
    expect(runs).toBe(1)
  })

  it('重入：任务里对同一会话再入队 → 具名 lane-reentrant，不死锁', async () => {
    const lane = silentLane()
    const outcome = await lane.run({ laneKey: 'session-monkey', workKey: 'outer' }, async () => {
      await expect(lane.run({ laneKey: 'session-monkey', workKey: 'inner' }, async () => 'inner'))
        .rejects.toThrow('lane-reentrant')
      return 'outer-done'
    })

    expect(outcome.value).toBe('outer-done')
  })

  it('队列深度上限 32：超出的那件具名 lane-busy，不无界堆积', async () => {
    const lane = silentLane()
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const running = lane.run({ laneKey: 'session-monkey', workKey: 'running' }, async () => {
      await gate
      return 'running'
    })
    const queued = Array.from({ length: 32 }, (_, index) => lane.run(
      { laneKey: 'session-monkey', workKey: `queued-${index}` }, async () => index
    ))

    await expect(lane.run({ laneKey: 'session-monkey', workKey: 'overflow' }, async () => 'no'))
      .rejects.toThrow('lane-busy')
    release?.()
    await Promise.all([running, ...queued])
  })

  it('租期过：车道标记 lease-expired 并只记一行；那一单自己结束后才放行排队者', async () => {
    const timers = manualTimers()
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    const lane = createConversationLane({
      scheduleTimeout: timers.schedule,
      log: (event, fields) => { logs.push({ event, fields }) }
    })
    const order: string[] = []
    let releaseA: (() => void) | undefined
    const gateA = new Promise<void>((resolve) => { releaseA = resolve })
    const first = lane.run({ laneKey: 'session-monkey', workKey: 'A', leaseMs: 100 }, async () => {
      await gateA
      order.push('A-done')
      return 'A'
    })
    const second = lane.run({ laneKey: 'session-monkey', workKey: 'B' }, async () => {
      order.push('B-start')
      return 'B'
    })

    timers.fireLast()
    expect(lane.status()).toMatchObject([{ runningWorkKey: 'A', depth: 1, leaseExpired: true }])
    expect(order).toEqual([])
    expect(logs.filter((line) => line.event === 'conversation-lane-lease-expired')).toHaveLength(1)

    releaseA?.()
    await first
    await second
    expect(order).toEqual(['A-done', 'B-start'])
    expect(lane.status()).toEqual([])
  })

  it('forceRelease：运行行判终态后可放行下一件，被放弃的那一单以后回来也不改车道', async () => {
    const timers = manualTimers()
    const lane = createConversationLane({ scheduleTimeout: timers.schedule, log: () => undefined })
    let releaseA: (() => void) | undefined
    const gateA = new Promise<void>((resolve) => { releaseA = resolve })
    const first = lane.run({ laneKey: 'session-monkey', workKey: 'A', leaseMs: 100 }, async () => {
      await gateA
      return 'A'
    })
    const second = lane.run({ laneKey: 'session-monkey', workKey: 'B' }, async () => 'B')

    timers.fireLast()
    lane.forceRelease('A')

    await expect(second).resolves.toMatchObject({ value: 'B' })
    releaseA?.()
    await expect(first).resolves.toMatchObject({ value: 'A' })
    expect(lane.status()).toEqual([])
  })

  it('日志只写 laneKeyHash：原会话键不落日志，耗时与结果都有', async () => {
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    const log: ConversationLaneLog = (event, fields) => { logs.push({ event, fields }) }
    const lane = createConversationLane({ log })

    await lane.run({ laneKey: 'session-monkey', workKey: 'run-1' }, async () => 'ok')

    const line = logs.find((entry) => entry.event === 'conversation-lane-work')
    expect(line).toBeDefined()
    expect(line?.fields).toMatchObject({ workKey: 'run-1', outcome: 'ok' })
    expect(typeof line?.fields.queueWaitMs).toBe('number')
    expect(typeof line?.fields.runMs).toBe('number')
    expect(JSON.stringify(logs)).not.toContain('session-monkey')
    expect(String(line?.fields.laneKeyHash)).toMatch(/^[0-9a-f]{8}$/u)
  })
})
