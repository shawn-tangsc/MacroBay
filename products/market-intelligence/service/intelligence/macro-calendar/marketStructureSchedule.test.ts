import { describe, expect, it } from 'vitest'

import {
  lastBusinessDayOfMonth, lastWeekdayOfMonth, marketStructureSchedule, nthWeekdayOfMonth,
  type MarketStructureOverride
} from './marketStructureSchedule'

/**
 * 国际市场规则日程（2026-11 用户定，架构师裁形状）。夹具是 **2026-12 起 14 个月**——
 * 与期权到期同一口径：覆盖一整年 + 两个月余量，跑一次够用一年。
 *
 * 断言只钉用户点名的那几件事：四巫日、纳指重排、Russell、MSCI 四个生效日、两个半日市、
 * 区间边界。其余条数不钉，免得以后加规则就红。
 */
const WINDOW = { afterDay: '2026-12-01', months: 14 } as const
const schedule = marketStructureSchedule(WINDOW)
const daysOf = (ruleId: string): string[] =>
  schedule.days.filter((entry) => entry.ruleId === ruleId && entry.basis === 'rule').map((entry) => entry.day)

describe('the market-structure rules generate the days the reader asked for', () => {
  it('puts quad witching on the third Friday of the quarter months', () => {
    expect(daysOf('market.quad-witching')).toEqual(['2026-12-18', '2027-03-19', '2027-06-18', '2027-09-17', '2027-12-17'])
  })

  /** 指数季度调整：**执行**在第三个周五、**生效**是之后第一个交易日（用户 2026-12-02 定）。 */
  it('keeps the quarterly index rebalance a separate entry on the same day', () => {
    expect(daysOf('market.index-rebalance-quarterly')).toEqual([
      '2026-12-18', '2026-12-21',
      '2027-03-19', '2027-03-22',
      '2027-06-18', '2027-06-21',
      '2027-09-17', '2027-09-20',
      '2027-12-17', '2027-12-20'
    ])
  })

  /**
   * 纳指年度重排：三个时点（Nasdaq 方法学；Chief 2026-12-02 核）。
   * 公告＝生效前第 6 个交易日收盘后、执行＝第三个周五收盘、生效＝之后第一个交易日开盘。
   */
  it('puts the annual index rebalance on the third Friday of December', () => {
    expect(daysOf('market.index-rebalance-annual')).toEqual([
      '2026-12-11', '2026-12-18', '2026-12-21',
      '2027-12-10', '2027-12-17', '2027-12-20'
    ])
  })

  /** 三个时点必须同族、相位与时点各自可读，且 `(familyKey, phase)` 不重复。 */
  it('gives the annual rebalance one family with three distinct phases', () => {
    const rows = schedule.days.filter((entry) => entry.ruleId === 'market.index-rebalance-annual'
      && entry.basis === 'rule' && entry.familyKey === 'market.index-rebalance-annual:2026-Q4')
    const family = rows[0]?.familyKey
    expect(family).toBe('market.index-rebalance-annual:2026-Q4')
    expect(rows.every((entry) => entry.familyKey === family)).toBe(true)
    expect(rows.map((entry) => `${entry.day}:${entry.phase}:${entry.dayTiming}:${entry.dateBasis}`)).toEqual([
      '2026-12-11:announcement:after-close:official',
      '2026-12-18:execution:close:official',
      '2026-12-21:effective:open:official'
    ])
    const keys = schedule.days.map((entry) => `${entry.familyKey}|${entry.phase}`)
    expect(new Set(keys).size).toBe(keys.length)
  })

  /** 季度调整取不到官方公告（2026-12-02 四个地址全 403），两行都必须标「按规则推算」。 */
  it('marks the quarterly rebalance as rule-derived and quad witching as official', () => {
    const quarterly = schedule.days.filter((entry) => entry.ruleId === 'market.index-rebalance-quarterly')
    expect(quarterly.every((entry) => entry.dateBasis === 'rule-derived')).toBe(true)
    expect(quarterly.map((entry) => entry.phase)).toEqual(quarterly.map((_, index) => index % 2 === 0 ? 'execution' : 'effective'))
    const quad = schedule.days.filter((entry) => entry.ruleId === 'market.quad-witching')
    expect(quad.every((entry) => entry.dateBasis === 'official' && entry.phase === 'single' && entry.dayTiming === 'close')).toBe(true)
  })

  it('puts the annual reconstitution on the last Friday of June', () => {
    expect(daysOf('market.index-reconstitution-annual')).toEqual(['2027-06-25'])
  })

  it('puts the mid-quarter rebalance on the last business day of Feb/May/Aug/Nov', () => {
    expect(daysOf('market.index-rebalance-mid-quarter'))
      .toEqual(['2027-02-26', '2027-05-31', '2027-08-31', '2027-11-30'])
  })

  /**
   * 半日市：感恩节次日 + 12-24；**只有是交易日才算**。
   *
   * 2027-12-24 是圣诞节的补休日（12-25 周六 → 调到周五），那天整日休市、不是半日市，
   * 所以窗口里只有 2026-12-24 一条——这条用例同时也是「不许把休市写成半日市」的判据。
   */
  it('puts the half days only on days that really trade a shorter session', () => {
    expect(daysOf('market.half-day-thanksgiving-next')).toEqual(['2027-11-26'])
    expect(daysOf('market.half-day-christmas-eve')).toEqual(['2026-12-24'])
  })

  it('drops a half day that lands on a weekend', () => {
    // 2028-12-24 是周日：那天没有半日市，也不许挪到别的日子。
    const window = marketStructureSchedule({ afterDay: '2028-12-01', months: 2 })
    expect(window.days.filter((entry) => entry.ruleId === 'market.half-day-christmas-eve')).toEqual([])
  })

  it('only registers the monthly options expiry, without re-implementing its dates', () => {
    expect(schedule.deferred).toContainEqual({ ruleId: 'market.monthly-options-expiry', deferTo: 'options-expiry' })
    // 这条规则一天都不生成：日期与时刻归期权到期那套规则。
    expect(schedule.days.some((entry) => entry.ruleId === 'market.monthly-options-expiry')).toBe(false)
  })
})

describe('the ranges are ranges, not days', () => {
  const rangeOf = (ruleId: string, from: string): { from: string; to: string } | undefined =>
    schedule.ranges.find((entry) => entry.ruleId === ruleId && entry.from === from)

  it('covers the tax-loss season from October 1 to December 31', () => {
    expect(rangeOf('market.tax-loss-harvest', '2027-10-01')).toEqual({ ruleId: 'market.tax-loss-harvest', from: '2027-10-01', to: '2027-12-31' })
  })

  it('runs each earnings season six weeks from mid-month', () => {
    expect(rangeOf('market.earnings-season', '2027-01-15')).toEqual({ ruleId: 'market.earnings-season', from: '2027-01-15', to: '2027-02-25' })
    expect(rangeOf('market.earnings-season', '2027-04-15')).toBeDefined()
    expect(rangeOf('market.earnings-season', '2027-07-15')).toBeDefined()
    expect(rangeOf('market.earnings-season', '2027-10-15')).toBeDefined()
  })

  it('keeps the year-end window dressing to the last two weeks', () => {
    expect(rangeOf('market.year-end-window-dressing', '2027-12-18')).toEqual({ ruleId: 'market.year-end-window-dressing', from: '2027-12-18', to: '2027-12-31' })
  })

  /** 区间不是日期：它一天都不进 `days`，所以不会改变「当天 N 条」。 */
  it('never emits a range as a single day', () => {
    const ids = new Set(schedule.days.map((entry) => entry.ruleId))
    for (const rangeId of ['market.tax-loss-harvest', 'market.earnings-season', 'market.year-end-window-dressing']) {
      expect(ids.has(rangeId as never), `${rangeId} 不许出现在单日里`).toBe(false)
    }
  })
})

describe('the generator is idempotent and honours yearly overrides', () => {
  it('returns exactly the same schedule when run twice', () => {
    expect(marketStructureSchedule(WINDOW)).toEqual(marketStructureSchedule(WINDOW))
  })

  const override: MarketStructureOverride = {
    ruleId: 'market.index-reconstitution-annual', year: 2027, day: '2027-06-24',
    reason: '官方改期', source: 'index provider notice'
  }

  it('moves the day and marks it as an override', () => {
    const withOverride = marketStructureSchedule({ ...WINDOW, overrides: [override] })
    const entry = withOverride.days.find((day) => day.ruleId === override.ruleId && day.basis === 'override')
    expect(entry?.day).toBe('2027-06-24')
  })

  /** 规则与官方不一致时**两端都留**：规则算出来的那天照样在，差异另记一条。 */
  it('keeps both the rule day and the override day, and reports the difference', () => {
    const withOverride = marketStructureSchedule({ ...WINDOW, overrides: [override] })
    const ruleDays = withOverride.days.filter((day) => day.ruleId === override.ruleId && day.basis === 'rule').map((day) => day.day)
    expect(ruleDays).toContain('2027-06-25')
    expect(withOverride.differences).toContainEqual({
      ruleId: override.ruleId, year: 2027, rule: '2027-06-25', override: '2027-06-24'
    })
  })

  it('goes back to the rule day when the override is removed', () => {
    const withoutOverride = marketStructureSchedule({ ...WINDOW, overrides: [] })
    expect(withoutOverride.days.filter((day) => day.ruleId === override.ruleId).map((day) => day.day))
      .toEqual(['2027-06-25'])
    expect(withoutOverride.differences).toEqual([])
  })

  /** 覆盖到同一天不算差异：只换 `basis`，不写一条假的「不一致」。 */
  it('reports no difference when the override names the same day as the rule', () => {
    const same = marketStructureSchedule({ ...WINDOW, overrides: [{ ...override, day: '2027-06-25' }] })
    expect(same.differences).toEqual([])
    expect(same.days.filter((day) => day.ruleId === override.ruleId).map((day) => day.basis)).toEqual(['override'])
  })
})

describe('the date helpers agree with the calendar', () => {
  it('finds the third Friday, the last Friday and the last business day', () => {
    expect(nthWeekdayOfMonth(2027, 3, 5, 3)).toBe('2027-03-19')
    expect(nthWeekdayOfMonth(2027, 2, 5, 5)).toBeUndefined()
    expect(lastWeekdayOfMonth(2027, 6, 5)).toBe('2027-06-25')
    expect(lastBusinessDayOfMonth(2027, 5)).toBe('2027-05-31')
    // 月末是周日（2027-10-31）：最后一个工作日退到周五 10-29。
    expect(lastBusinessDayOfMonth(2027, 10)).toBe('2027-10-29')
  })

  it('returns nothing for a window that cannot be read', () => {
    expect(marketStructureSchedule({ afterDay: 'not-a-day', months: 14 }).days).toEqual([])
    expect(marketStructureSchedule({ afterDay: '2026-12-01', months: 0 }).days).toEqual([])
  })
})
