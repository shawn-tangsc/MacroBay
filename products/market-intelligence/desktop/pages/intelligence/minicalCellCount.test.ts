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
    const { visible, hidden } = cellCountParts(three, 4, true)
    expect(visible).toEqual([])
    // 关键：不是 +3。
    expect(hidden).toBe(0)
  })

  it('still counts a real release that sits on the same day', () => {
    const mixed = [item('evt.quad-witching'), item('US.CPI.NSA.YOY')]
    const { hidden } = cellCountParts(mixed, 0, true)
    expect(hidden).toBe(1)
  })
})

/**
 * **名字位收谁**（用户 2026-12-01「在格子上像一级指标那样给我显示上去呀，这上面2级指标不要再显示了」，
 * 界面设计定规则）：一级指标 + 结构日；二级及以下只进「当天 N 条」。
 */
describe('名字位：一级指标与结构日，二级只进数字', () => {
  it('12-03 那种：1 条一级露名、3 条二级进 +3，且结构日不算进去', () => {
    const day = [item('US.CORE_CPI.NSA.YOY'), item('US.RETAIL_SALES.SA.MOM'),
      item('US.PPI.SA.MOM'), item('US.TRADE_BALANCE.NONE.DIFF')]
    const { visible, hidden, structure } = cellCountParts(day, 2, false)
    expect(visible.map((entry) => entry.metricKey)).toEqual(['US.CORE_CPI.NSA.YOY'])
    expect(hidden).toBe(3)
    expect(structure).toBeUndefined()
  })

  it('12-18 那种：只有三条规则日程时露「四巫日」、不出现 +N', () => {
    const day = [item('evt.quad-witching'), item('evt.index-rebalance-quarterly'), item('evt.index-rebalance-annual')]
    const { visible, hidden, structure } = cellCountParts(day, 2, true)
    expect(visible).toEqual([])
    expect(structure?.metricKey).toBe('evt.quad-witching')
    expect(hidden).toBe(0)
  })

  it('一级把行占满时结构日让位：只留左缘，不抢名字位', () => {
    const day = [item('US.CORE_CPI.NSA.YOY'), item('US.CPI.NSA.YOY'), item('US.NONFARM.SA.CHANGE'),
      item('evt.quad-witching')]
    const { visible, structure, hidden } = cellCountParts(day, 2, true)
    expect(visible).toHaveLength(2)
    expect(visible.every((entry) => !entry.metricKey.startsWith('evt.'))).toBe(true)
    expect(structure).toBeUndefined()
    // 一级那条超出上限的进数字；结构日不进。
    expect(hidden).toBe(1)
  })

  it('30 天窗外结构日连名字都不出（与左缘同一个判据）', () => {
    const day = [item('evt.quad-witching')]
    expect(cellCountParts(day, 2, true).structure?.metricKey).toBe('evt.quad-witching')
    expect(cellCountParts(day, 2, false).structure).toBeUndefined()
  })

  it('决议类事件仍占名字位：议息这类没有分级，但读者要靠它知道那天有没有会', () => {
    const day = [item('US.FOMC.2026-12-09')]
    expect(cellCountParts(day, 2, false).visible.map((entry) => entry.metricKey)).toEqual(['US.FOMC.2026-12-09'])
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
