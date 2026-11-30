import { describe, expect, it } from 'vitest'

import { cellCountParts } from './minicalCellCount'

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
