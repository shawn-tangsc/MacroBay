import { describe, expect, it } from 'vitest'

import { cellCountParts, hasStructureMark } from './minicalCellCount'

/**
 * **规则日程不进「当天 N 条」的防线**（Chief 2026-11-30）：12-18 那天只有三条规则日程、零条发布，
 * 真机上却显示 `+3`——把角标那三条算进了条数。这条用例防它再来一次。
 */
const item = (metricKey: string) => ({ metricKey })

describe('月格计数：规则日程只出角标', () => {
  it('counts nothing on a day that only holds rule schedule', () => {
    const three = [item('evt.quad-witching'), item('evt.index-rebalance-quarterly'), item('evt.index-rebalance-annual')]
    const { visible, hidden } = cellCountParts(three, 4)
    expect(visible).toEqual([])
    // 关键：不是 +3。
    expect(hidden).toBe(0)
  })

  it('still counts a real release that sits on the same day', () => {
    const mixed = [item('evt.quad-witching'), item('US.CPI.NSA.YOY')]
    const { hidden } = cellCountParts(mixed, 0)
    expect(hidden).toBe(1)
  })
})

describe('黑色星期五：左缘与半日市红框互不顶替', () => {
  const blackFriday = { metricKey: 'evt.black-friday' }
  const other = { metricKey: 'evt.oil-rig-count' }

  it('draws the left edge only while the structure-day row is there', () => {
    // 真库 11-27：结构日行在 → 左缘在（今天=11-30 时它在 ±30 天内）。
    expect(hasStructureMark([blackFriday, other], '2026-11-27', '2026-11-30')).toBe(true)
    // 删掉那一行 → 左缘消失；半日市红框来自 day_notes，与这里完全独立，不受影响。
    expect(hasStructureMark([other], '2026-11-27', '2026-11-30')).toBe(false)
  })

  it('stops drawing it outside the 30-day window', () => {
    expect(hasStructureMark([blackFriday], '2026-11-27', '2026-11-30')).toBe(true)
    // 第 31 天起不画，第 30 天仍画。
    expect(hasStructureMark([blackFriday], '2026-11-27', '2026-12-27')).toBe(true)
    expect(hasStructureMark([blackFriday], '2026-11-27', '2026-12-28')).toBe(false)
  })
})
