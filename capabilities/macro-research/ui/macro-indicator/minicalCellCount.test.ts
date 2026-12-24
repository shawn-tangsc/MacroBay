import { describe, expect, it } from 'vitest'

import { cellCountParts, hasStructureMark, minicalExpiryLabel } from '@capabilities/event-watch/ui'
import { marketStructureEventKeys, marketStructureNamePriority } from '@capabilities/event-watch/browser'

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
 * **会期行不占月格名字位**（用户 2026-12-09）：`US.FOMC.<日期>` 是日期型央行活动（美东会期日），
 * 摆在名字位会和同一天有时刻的政策声明并排，读成「利率时间差一天」。
 * 它仍计入「当天 N 条」；有时刻的决议（minute）照常出名字。
 * 红证：去掉 `cellCountParts` 里 `sessionOnly` 那一条 → 第一例红。
 */
describe('月格名字位：会期行不占行', () => {
  const session = { metricKey: 'US.FOMC.2026-12-09', sessionOnly: true }
  it('日期型央行活动只进数字，不出名字', () => {
    const { slots, hidden } = cellCountParts([session, item('US.CPI.NSA.YOY')], 2, true)
    expect(keysOf(slots)).toEqual(['US.CPI.NSA.YOY'])
    expect(hidden).toBe(1)
  })

  it('有时刻的决议照常出名字（不一刀切）', () => {
    const { slots } = cellCountParts([item('evt.monetary-policy-statement')], 2, true)
    expect(keysOf(slots)).toEqual(['evt.monetary-policy-statement'])
  })
})

/**
 * **名字位收谁、按什么顺序填**（用户 2026-12-01 定稿，Chief 转达）：
 * 一级指标（含决议类）→ 节日（格子顶部那块，原结构不动）→ 结构日 → 二级指标；
 * 按这个顺序依次填，填满为止，其余进「当天 N 条」；三级与未分级永不进名字位。
 */
/** 槽位 → 断言用的短名：结构日标 `structure:` 前缀（它与发布行同形但含义不同）。 */
const keysOf = (slots: readonly { kind: string; item?: { metricKey: string }; name?: string }[]) =>
  slots.map((slot) => slot.kind === 'structure' ? `structure:${slot.item?.metricKey ?? ''}`
    : slot.kind === 'expiry' ? `expiry:${slot.name ?? ''}`
      : `${slot.item?.metricKey ?? ''}`)

describe('名字位填充：一级 → 结构日 → 二级', () => {
  it('① 一级 + 结构日 + 二级、只够两行：显示一级与结构日，二级进 +N', () => {
    const day = [item('US.CORE_CPI.NSA.YOY'), item('evt.quad-witching'), item('US.RETAIL_SALES.SA.MOM')]
    const { slots, hidden } = cellCountParts(day, 2, true)
    expect(keysOf(slots)).toEqual(['US.CORE_CPI.NSA.YOY', 'structure:evt.quad-witching'])
    expect(hidden).toBe(1)
  })

  it('② 只有二级与结构日：结构日在前、二级在后', () => {
    const day = [item('US.RETAIL_SALES.SA.MOM'), item('evt.quad-witching')]
    const { slots } = cellCountParts(day, 2, true)
    expect(keysOf(slots)).toEqual(['structure:evt.quad-witching', 'US.RETAIL_SALES.SA.MOM'])
  })

  it('③ 12-18 行数够时一行一个：四巫日 / 季度调整 / 年度重排，且不出现 +N', () => {
    const day = [item('evt.index-rebalance-annual'), item('evt.quad-witching'), item('evt.index-rebalance-quarterly')]
    const { slots, hidden } = cellCountParts(day, 3, true)
    expect(keysOf(slots)).toEqual(['structure:evt.quad-witching', 'structure:evt.index-rebalance-quarterly',
      'structure:evt.index-rebalance-annual'])
    expect(hidden).toBe(0)
  })

  it('③b 只够两行：显示前两条，第三条既不显示也不进 +N', () => {
    const day = [item('evt.index-rebalance-annual'), item('evt.quad-witching'), item('evt.index-rebalance-quarterly')]
    const { slots, hidden } = cellCountParts(day, 2, true)
    expect(keysOf(slots)).toEqual(['structure:evt.quad-witching', 'structure:evt.index-rebalance-quarterly'])
    // 结构日不是发布：省掉的那条不进「当天 N 条」。
    expect(hidden).toBe(0)
  })

  it('④ 行数够时二级指标也露名（不再一律被踢出）', () => {
    const day = [item('US.CORE_CPI.NSA.YOY'), item('evt.quad-witching'), item('US.RETAIL_SALES.SA.MOM')]
    const { slots, hidden } = cellCountParts(day, 3, true)
    expect(keysOf(slots)).toEqual(['US.CORE_CPI.NSA.YOY', 'structure:evt.quad-witching', 'US.RETAIL_SALES.SA.MOM'])
    expect(hidden).toBe(0)
  })

  it('一级把行占满时结构日与二级都让位：只留左缘，数字如实', () => {
    const day = [item('US.CORE_CPI.NSA.YOY'), item('US.CPI.NSA.YOY'), item('US.NONFARM.SA.CHANGE'),
      item('evt.quad-witching'), item('US.RETAIL_SALES.SA.MOM')]
    const { slots, hidden } = cellCountParts(day, 2, true)
    expect(keysOf(slots)).toEqual(['US.CORE_CPI.NSA.YOY', 'US.CPI.NSA.YOY'])
    // 当天 4 条发布（3 条一级 + 1 条二级）显示 2 条 → 数字 2；结构日不进数字。
    expect(hidden).toBe(2)
  })

  it('三级与未分级永不进名字位，只进数字', () => {
    const day = [item('evt.oil-rig-count'), item('US.UNKNOWN.SA.LEVEL')]
    const { slots, hidden } = cellCountParts(day, 4, false)
    expect(slots).toEqual([])
    expect(hidden).toBe(2)
  })

  it('30 天窗外结构日连名字都不出（与左缘同一个判据），二级照旧', () => {
    const day = [item('evt.quad-witching'), item('US.RETAIL_SALES.SA.MOM')]
    expect(keysOf(cellCountParts(day, 2, true).slots)).toEqual(['structure:evt.quad-witching', 'US.RETAIL_SALES.SA.MOM'])
    expect(keysOf(cellCountParts(day, 2, false).slots)).toEqual(['US.RETAIL_SALES.SA.MOM'])
  })

  it('决议类事件仍占名字位：议息这类没有分级，但读者要靠它知道那天有没有会', () => {
    const day = [item('US.FOMC.2026-12-09')]
    expect(keysOf(cellCountParts(day, 2, false).slots)).toEqual(['US.FOMC.2026-12-09'])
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

/**
 * **同一天的结构日全部显示、按固定优先级排序**（Chief 2026-12-01 真机：先写成「纳指年度重排」）。
 * 优先级表 `marketStructureNamePriority` 一处定义，这里逐级降级验它真在起作用。
 */
describe('结构日名字：全部显示、按固定优先级排序', () => {
  const quad = item('evt.quad-witching')
  const quarterly = item('evt.index-rebalance-quarterly')
  const annual = item('evt.index-rebalance-annual')

  // 行数给足：这里验的是排序，不是「几行装得下」（那个在上面 ③ / ③b 已分别钉住）。
  const structureNames = (day: readonly { metricKey: string }[]): readonly string[] =>
    cellCountParts(day, 4, true).structure.map((entry) => entry.metricKey)

  it('12-18 三条同时在（且按乱序喂进来）：按四巫日 → 季度调整 → 年度重排', () => {
    expect(structureNames([annual, quarterly, quad]))
      .toEqual(['evt.quad-witching', 'evt.index-rebalance-quarterly', 'evt.index-rebalance-annual'])
  })

  it('去掉四巫日 → 剩下两条，顺序不乱', () => {
    expect(structureNames([annual, quarterly]))
      .toEqual(['evt.index-rebalance-quarterly', 'evt.index-rebalance-annual'])
  })

  it('黑色星期五单独那天写它自己', () => {
    expect(structureNames([item('evt.black-friday')])).toEqual(['evt.black-friday'])
  })

  it('优先级表与事件码集合装的是同一批码（加一条只加一处，漏另一处会红）', () => {
    expect([...marketStructureNamePriority].sort()).toEqual([...marketStructureEventKeys].sort())
    // 集合也不许有重复码：重复会让「一条码一个优先级」失效。
    expect(new Set(marketStructureNamePriority).size).toBe(marketStructureNamePriority.length)
  })
})

/**
 * **重要期权到期在名字位写名字**（用户 2026-12-01：12-25 只有蓝边 + `+1`，读者认不出是什么）。
 * 优先级插在结构日之后、二级指标之前；名字出现时这条到期不再计入「当天 N 条」。
 */
describe('重要期权到期进名字位', () => {
  const expiry = item('evt.options-expiry')
  const smallExpiry = item('evt.options-expiry')

  it('重要到期：写一行「期权到期」，且不再计入 +N', () => {
    const day = [expiry]
    const { slots, hidden } = cellCountParts(day, 2, false, '期权到期')
    expect(keysOf(slots)).toEqual(['expiry:期权到期'])
    expect(slots[0]).toMatchObject({ kind: 'expiry', name: '期权到期' })
    // 同一个东西不许又出名字又算数。
    expect(hidden).toBe(0)
  })

  it('不过门槛的到期：不给名字、仍进 +1', () => {
    const { slots, hidden } = cellCountParts([smallExpiry], 2, false)
    expect(keysOf(slots)).toEqual([])
    expect(hidden).toBe(1)
  })

  it('季度末那条写「期权季度大到期」：判据只在 minicalExpiryLabel 一处', () => {
    const names = { monthly: '期权到期', quarterly: '期权季度大到期' }
    expect(minicalExpiryLabel('2026-12-25', names)).toBe('期权季度大到期')
    expect(minicalExpiryLabel('2026-11-27', names)).toBe('期权到期')
    expect(minicalExpiryLabel('2027-03-26', names)).toBe('期权季度大到期')
  })

  it('同日一级指标 + 重要到期：一级在前、到期在后', () => {
    const day = [expiry, item('US.CORE_CPI.NSA.YOY')]
    const { slots } = cellCountParts(day, 3, false, '期权到期')
    expect(keysOf(slots)).toEqual(['US.CORE_CPI.NSA.YOY', 'expiry:期权到期'])
  })

  it('结构日优先于到期、到期优先于二级指标', () => {
    const day = [item('US.RETAIL_SALES.SA.MOM'), expiry, item('evt.quad-witching')]
    const { slots } = cellCountParts(day, 4, true, '期权到期')
    expect(keysOf(slots)).toEqual(['structure:evt.quad-witching', 'expiry:期权到期', 'US.RETAIL_SALES.SA.MOM'])
  })
})
