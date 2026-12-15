import { describe, expect, it } from 'vitest'

import { selectLandedReleases } from './macroEventLandedNotifier'

/**
 * **网上共识不进偏离通知**（Chief 契约 §2.7 / 用户 2026-12-10）。
 *
 * 通知是对读者的强断言，只能建立在这两样上：源公布的共识、盘口共识。我方上网抓来的数
 * 不行——它既没有数据商口径，也没有盘口那层「有人用钱下注」的证据。
 *
 * 两条一起钉：① 网上共识的那条不产出落地通知；② 同一条把共识换成源给的（`valueSources`
 * 不带 `web-backfill`）→ 照常产出。这样「禁掉」与「没禁过头」的两个方向都被钉住。
 *
 * 红证 A5：去掉 `selectLandedReleases` 里那道判断 → 一条通知出现（用例红）。
 */
const release = {
  eventKey: '00000000-0000-4000-8000-0000000000a5', title: '美国 CPI 年率', countryCode: 'US',
  eventType: 'economic-indicator' as const, importance: 'high' as const,
  scheduledAt: '2026-12-10T13:30:00.000Z', eventNameKey: 'US.CPI.NSA.YOY',
  consensus: { displayValue: '3.1%' }, providerActual: { displayValue: '3.4%' }, providerPrevious: { displayValue: '3.0%' },
  source: 'Narwhal' as const, sourceObservedAt: '2026-12-10T13:31:00.000Z', coverage: 'observed-unverified' as const
}
const asOf = '2026-12-10T13:45:00.000Z'

describe('网上共识不触发偏离通知', () => {
  it('预期来自网上（valueSources.consensus=web-backfill）：一条通知都不出，并记进 webConsensus 一档', () => {
    const selection = selectLandedReleases([{
      ...release, valueSources: { consensus: 'web-backfill', updatedAt: '2026-12-10T12:00:00.000Z' }
    }] as never, asOf)
    expect(selection.landings).toEqual([])
    expect(selection.suppressed.webConsensus).toBe(1)
    // 不许混进「不可比」：那一档说的是算不出偏差，这里算得出、只是不该用它。
    expect(selection.suppressed.notComparable).toBe(0)
  })

  it('同一条换成源给的预期：照常产出（禁掉的那道判断没有禁过头）', () => {
    const selection = selectLandedReleases([{ ...release, valueSources: { consensus: 'source' } }] as never, asOf)
    expect(selection.landings).toHaveLength(1)
    expect(selection.landings[0]).toMatchObject({ actual: '3.4%', consensus: '3.1%', comparison: 'above' })
    expect(selection.suppressed.webConsensus).toBe(0)
  })
})
