import { describe, expect, it } from 'vitest'

import { createMonthFallbackLogGate, monthFallbackLogIntervalMs } from '@capabilities/event-watch'

/**
 * 回落日志的闸门（Chief 2026-12-10）：**同一个月的回落一分钟最多记一条**。
 *
 * 2026-12-09 18:52 那次 8 分钟 6117 条把日志淹没，判据反而看不见。挡的只是日志，
 * 不是回落本身；被挡下的条数攒着，下一条落地时写进 `suppressed`——「安静」不等于「没事」。
 */
describe('月读回落日志闸门', () => {
  it('同一个月：第一条记，之后一分钟内都被挡下并计数，窗口过了再记一次', () => {
    let clock = 0
    const gate = createMonthFallbackLogGate({ now: () => clock })
    expect(gate.admit('2026-12')).toEqual({ log: true, suppressed: 0 })
    for (let index = 0; index < 719; index += 1) expect(gate.admit('2026-12')).toEqual({ log: false })
    clock += monthFallbackLogIntervalMs - 1
    expect(gate.admit('2026-12'), '差一毫秒还在窗口里').toEqual({ log: false })
    clock += 1
    // 一分钟过完：记一条，并把这一分钟被挡掉的 720 条写出来（719 + 上一条）。
    expect(gate.admit('2026-12')).toEqual({ log: true, suppressed: 720 })
  })

  it('两个月各自的桶：一个月的噪音不吞掉另一个月的信号', () => {
    let clock = 0
    const gate = createMonthFallbackLogGate({ now: () => clock })
    expect(gate.admit('2026-12')).toEqual({ log: true, suppressed: 0 })
    expect(gate.admit('2027-01'), '另一个月照样能记').toEqual({ log: true, suppressed: 0 })
    expect(gate.admit('2026-12')).toEqual({ log: false })
  })
})
