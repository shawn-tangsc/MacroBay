import { describe, expect, it } from 'vitest'

import { createMacroCalendarSqlite } from '../macroCalendarSqlite'
import { migrateMacroCalendarSchema } from '../macroCalendarSchema'
import { readOptionsExpiryPageEntries } from '@capabilities/event-watch'
import { writeOptionsExpiryRound } from '@capabilities/event-watch'
import { significanceForRound, type ExpirySignificanceRow } from '@capabilities/event-watch'

/**
 * 「重要到期」门槛的反例（R46 §7，用户 2026-11-26 拍板 A 口径）：
 * **当月最大 且 占全链总持仓 ≥10%** 才算 `important`。
 *
 * 这一组用例只做一件事：**门槛真的会砍掉日子**。没有反例（随便都能过线）等于没实现——
 * 10% 这条线存在的意义就是「不到线的天不点蓝」。
 *
 * 分母一律是**全链总持仓**（探针 30.50B），不是「当月合计」：后者在 N ≤ 10 时让最大那天必然过线，
 * 门槛退化成「每月标一次」，而用户明确接受过「2027 年 1/6/9 月整月没有标记」。
 */
const TOTAL = 30_500_000_000

/** 按占全链的百分比造一行：金额精确到 1 美元以内，用例只判过不过线，不判打印格式。 */
const row = (day: string, percent: number): ExpirySignificanceRow => ({
  day, notionalUsd: Math.round(TOTAL * percent / 100)
})
const roundOf = (rows: readonly ExpirySignificanceRow[]) => ({
  totalNotionalUsd: TOTAL,
  complete: true,
  // 分母就是这些行的和：断言里用不到，但让它与真实读数同形。
  ...(rows.length === 0 ? {} : {})
})

describe('importance threshold: only the month max that clears 10% is important', () => {
  it('lights nothing when the month max only holds 8% of the chain', () => {
    // 12 月的最大日是 8%，另一天 92% 在别的月份：12 月一天都不该点。
    const rows = [row('2026-12-04', 8), row('2026-11-27', 92)]
    const verdicts = significanceForRound(rows, roundOf(rows))
    expect(verdicts.get('2026-12-04')).toBe('not-important')
    expect(verdicts.get('2026-11-27')).toBe('important')
    expect([...verdicts.values()].filter((value) => value === 'important')).toHaveLength(1)
  })

  it('lights exactly that day once the month max reaches 30%', () => {
    const rows = [row('2026-12-04', 30), row('2026-12-11', 25)]
    const verdicts = significanceForRound(rows, roundOf(rows))
    expect(verdicts.get('2026-12-04')).toBe('important')
    // 同月第二大的那天金额再大也不是「当月最大」，不点。
    expect(verdicts.get('2026-12-11')).toBe('not-important')
  })

  it('leaves 2027 January, June and September with no blue bar at all', () => {
    // 探针真数（全链分母 30.50B）：这三个月各自的当月最大都过不了 10%。
    const rows = [
      row('2027-01-29', 6.02), row('2027-03-26', 12.92), row('2027-06-25', 5.67), row('2027-09-24', 3.59),
      row('2026-11-26', 1.21), row('2026-11-27', 24.71), row('2026-11-28', 0.31), row('2026-11-29', 0.12),
      row('2026-12-04', 6.09), row('2026-12-11', 2.54), row('2026-12-25', 36.82)
    ]
    const verdicts = significanceForRound(rows, roundOf(rows))
    const importantIn = (month: string) => [...verdicts.entries()]
      .filter(([day, value]) => day.startsWith(month) && value === 'important')
      .map(([day]) => day)
    expect(importantIn('2027-01')).toEqual([])
    expect(importantIn('2027-06')).toEqual([])
    expect(importantIn('2027-09')).toEqual([])
    // 过线的月份照常标：门槛不是「全都不点」。
    expect(importantIn('2027-03')).toEqual(['2027-03-26'])
    expect(importantIn('2026-11')).toEqual(['2026-11-27'])
    expect(importantIn('2026-12')).toEqual(['2026-12-25'])
  })

  it('treats the 10% boundary by comparison, not by division', () => {
    // 边界一格：正好 10% 过线；差一点点不过。用乘法写，`0.1` 的浮点尾巴进不来。
    const atBoundary = [row('2026-12-04', 10)]
    expect(significanceForRound(atBoundary, roundOf(atBoundary)).get('2026-12-04')).toBe('important')
    const below = [{ day: '2026-12-04', notionalUsd: TOTAL / 10 - 1 }]
    expect(significanceForRound(below, roundOf(below)).get('2026-12-04')).toBe('not-important')
  })

  it('says uncomputable, not not-important, when the round has no usable denominator', () => {
    const rows = [row('2027-01-29', 6.02)]
    for (const round of [
      { totalNotionalUsd: null, complete: true },
      { totalNotionalUsd: TOTAL, complete: false },
      { totalNotionalUsd: 0, complete: true }
    ]) {
      expect(significanceForRound(rows, round).get('2027-01-29')).toBe('uncomputable')
    }
  })
})

/**
 * 读侧守卫（架构师 2026-11-26 的 13b）：函数对，不代表读口交上去的分母对。
 * 这条读 2027-01 那一页——只有读口真的交**全链**分母时，01-29 才是 `not-important`；
 * 谁把分母换成「当月合计」（1.84B），01-29 就变成 100% → `important`，这里立刻红。
 */
describe('read port hands the chain-wide denominator to the threshold', () => {
  it('keeps 2027-01-29 not-important although it is that month’s max', () => {
    const storage = createMacroCalendarSqlite(':memory:')
    try {
      migrateMacroCalendarSchema(storage.database)
      const observedAt = '2026-11-26T02:16:00.000Z'
      // 一个月档一行；01-29 是 1 月唯一（也是最大）的到期日，占全链 6.02%。
      writeOptionsExpiryRound(storage.database, [{
        expiryDate: '2027-01-29', currency: 'BTC', settlementPeriod: 'month',
        expiryAt: '2027-01-29T08:00:00.000Z', observedAt,
        notionalUsd: 1_840_000_000, openInterestTotal: 1_000, openInterestCalls: 400, openInterestPuts: 600,
        state: 'available', contracts: 10
      }], { observedAt, totalNotionalUsd: TOTAL, state: 'available', scopeRowCount: 1 }, 'deribit-options')
      const [entry] = readOptionsExpiryPageEntries(storage.database, ['2027-01-29'], { enabled: true })
      expect(entry?.significance).toBe('not-important')
    } finally { storage.close() }
  })
})