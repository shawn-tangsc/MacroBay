import { describe, expect, it, vi } from 'vitest'

import { BROADCAST_COALESCE_INTERVAL_MS, createCoalescedBroadcast } from './coalescedBroadcast'

type Timer = { run: () => void; delayMs: number }

function harness(input: { measureBytes?: (value: string) => number; onStats?: (stats: unknown) => void } = {}) {
  let clock = 1_000_000
  const timers: Timer[] = []
  const sent: string[] = []
  const broadcast = createCoalescedBroadcast<string>({
    channel: 'agentsRuntimeStateChanged',
    send: (value) => { sent.push(value) },
    ...(input.measureBytes === undefined ? {} : { measureBytes: input.measureBytes }),
    ...(input.onStats === undefined ? {} : { onStats: input.onStats }),
    now: () => clock,
    schedule: (run, delayMs) => {
      const timer: Timer = { run, delayMs }
      timers.push(timer)
      return timer
    },
    cancel: (handle) => {
      const index = timers.indexOf(handle as Timer)
      if (index >= 0) timers.splice(index, 1)
    }
  })
  return {
    broadcast,
    sent,
    timers,
    advance: (ms: number) => { clock += ms },
    /** 推进时间并触发当前窗口的定时器（模拟一次窗口结束）。 */
    tick: () => {
      const timer = timers.shift()
      if (timer === undefined) return false
      timer.run()
      return true
    }
  }
}

describe('合并广播', () => {
  it('第一个包立刻发，窗口内的后续合并成一次尾包，且尾包是最后一次的值', () => {
    const h = harness()

    h.broadcast.push('a')
    expect(h.sent).toEqual(['a'])
    expect(h.timers).toHaveLength(1)
    expect(h.timers[0]?.delayMs).toBe(BROADCAST_COALESCE_INTERVAL_MS)

    h.advance(10)
    h.broadcast.push('b')
    h.advance(10)
    h.broadcast.push('c')
    expect(h.sent).toEqual(['a'])

    h.advance(BROADCAST_COALESCE_INTERVAL_MS)
    h.tick()
    expect(h.sent).toEqual(['a', 'c'])
  })

  it('窗口内没有新包就回到空闲，下一次 push 仍然立刻发', () => {
    const h = harness()
    h.broadcast.push('a')
    h.tick()
    expect(h.timers).toHaveLength(0)

    h.broadcast.push('b')
    expect(h.sent).toEqual(['a', 'b'])
  })

  it('连续推送 10 次（每 20ms 一次）→ 发送次数受窗口约束，最后一次一定发出去', () => {
    const h = harness()
    for (let index = 0; index < 10; index += 1) {
      h.broadcast.push(`v${index}`)
      h.advance(20)
    }
    // 把窗口一路推完
    while (h.tick()) { /* 排空定时器 */ }

    expect(h.sent[0]).toBe('v0')
    expect(h.sent[h.sent.length - 1]).toBe('v9')
    // 10 次推送 → 最多 5 次发送（200ms 窗口 / 20ms 间隔 + 首包）
    expect(h.sent.length).toBeLessThanOrEqual(5)
    expect(h.sent.length).toBeGreaterThanOrEqual(2)
  })

  it('flush 立刻发待发的尾包', () => {
    const h = harness()
    h.broadcast.push('a')
    h.broadcast.push('b')
    h.broadcast.flush()

    expect(h.sent).toEqual(['a', 'b'])
    expect(h.timers).toHaveLength(0)
  })

  it('统计行给出合并前的次数与被合并的次数（这就是「高频」的证据）', () => {
    const stats: unknown[] = []
    const h = harness({ onStats: (entry) => { stats.push(entry) } })

    for (let index = 0; index < 4; index += 1) {
      h.broadcast.push(`v${index}`)
      h.advance(20)
    }
    h.advance(10_000)
    h.tick()

    expect(stats).toHaveLength(1)
    expect(stats[0]).toMatchObject({
      channel: 'agentsRuntimeStateChanged',
      received: 4,
      sent: 2,
      dropped: 2
    })
  })

  it('字节数最多每 5 秒量一次（量它本身要序列化）', () => {
    const measure = vi.fn((value: string) => value.length)
    const h = harness({ measureBytes: measure })

    h.broadcast.push('aaaa')
    h.broadcast.push('bbbb')
    h.tick()
    expect(measure).toHaveBeenCalledTimes(1)

    // 5 秒后再发才重新量（尾包在窗口结束时发出时才量）
    h.advance(6_000)
    h.broadcast.push('cccc')
    h.tick()
    expect(measure).toHaveBeenCalledTimes(2)
  })
})
