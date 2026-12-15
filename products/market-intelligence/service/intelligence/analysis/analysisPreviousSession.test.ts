import { describe, expect, it } from 'vitest'

import { previousSessionOf } from './analysisPreviousSession'

/**
 * 「上一个盘口」的取数（用户 16:5x 质问「12 分钟前就有读数，怎么算没有上一盘」）。
 * 判据与分类同一条：三条 schedule.*，或**没有绑定模块的手动运行**（面板「立即分析」）。
 */
const run = (id: string, triggerKey: string, queuedAt: string, moduleId: string | null = null) =>
  ({ id, triggerKey, status: 'succeeded', snapshotId: `snap-${id}`, queuedAt, moduleId })
const snap = (asOf: string) => ({
  asOf,
  facts: [{ metric: 'price-return-24h', value: '-2.24', unit: 'percent', observedAt: asOf }]
})

describe('上一个盘口的取数', () => {
  it('finds the manual "analyze now" run from 12 minutes ago as the previous session', () => {
    // 真机：16:30 那盘是 manual.refresh、无模块；16:42 也是 manual.refresh。
    // 旧判据只认 schedule.*，于是明明 12 分钟前刚跑过也报「没有上一盘」。
    const runs = [run('prev', 'manual.refresh', '2026-12-06T08:30:24.000Z'), run('cur', 'manual.refresh', '2026-12-06T08:42:00.000Z')]
    const previous = previousSessionOf(
      { id: 'cur', triggerKey: 'manual.refresh', queuedAt: '2026-12-06T08:42:00.000Z', moduleId: null },
      runs,
      () => snap('2026-12-06T08:30:00.000Z')
    )
    expect(previous?.asOf).toBe('2026-12-06T08:30:00.000Z')
    expect(previous?.readings[0]?.metric).toBe('price-return-24h')
  })

  it('does not borrow a module-bound re-run as the previous session', () => {
    // 带模块的重跑属于「读者重跑」，不是这一档的上一盘。
    const runs = [run('prev', 'manual.refresh', '2026-12-06T08:30:00.000Z', 'market-state'), run('cur', 'schedule.europe.open', '2026-12-06T08:42:00.000Z')]
    expect(previousSessionOf({ id: 'cur', triggerKey: 'schedule.europe.open', queuedAt: '2026-12-06T08:42:00.000Z' }, runs, () => snap('2026-12-06T08:30:00.000Z'))).toBeUndefined()
  })
})
