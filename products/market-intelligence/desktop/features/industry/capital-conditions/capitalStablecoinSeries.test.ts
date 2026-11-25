import { describe, expect, it } from 'vitest'

import { summarizeStablecoinSeries, type StablecoinSeriesRow } from './capitalStablecoinSeries'

/**
 * 用户 2026-11-25 定的口径，一条用例一个判据：
 *
 * ① 7 根柱之和 = 7D 格，逐分不差；
 * ② 1D = 最后一根柱，日期取序列最后一天；
 * ③ 源端 prevDay/prevWeek/prevMonth 与这三格无关（这里根本没有它们的入口）；
 * ④ 窗口不满不凑数（30D 要 31 个完整日）；
 * ⑤ 百分比分母是**窗口起点**的供给，不是终点。
 *
 * 序列是「日供给」：第 i 天的净流 = total[i] − total[i−1]，所以构造函数先造供给再落成行。
 */
function series(supplies: readonly number[]): StablecoinSeriesRow[] {
  return supplies.map((totalUsd, index) => ({
    tradingDate: new Date(Date.parse('2026-10-01T00:00:00.000Z') + index * 86_400_000).toISOString().slice(0, 10),
    netFlowUsd: index === 0 ? 0 : totalUsd - supplies[index - 1]!,
    totalUsd
  }))
}

/** 30 天里每天 +10M（起点 1000M）→ 供给 1000M..1300M，共 31 个点。 */
const thirtyOneDays = Array.from({ length: 31 }, (_, index) => 1_000_000_000 + index * 10_000_000)

describe('stablecoin daily series summary', () => {
  it('sums the last seven bars exactly as the 7D cell (criterion 1)', () => {
    const rows = series(thirtyOneDays)
    const summary = summarizeStablecoinSeries(rows)
    const sevenDay = summary.windows.find((window) => window.days === 7)!

    const lastSevenBars = rows.slice(-7).reduce((sum, row) => sum + row.netFlowUsd, 0)
    expect(lastSevenBars).toBe(7 * 10_000_000)
    expect(sevenDay.netFlowUsd).toBe(lastSevenBars)
    // 逐分不差：两个数不是「约等于」，是同一个值。
    expect(sevenDay.netFlowUsd - lastSevenBars).toBe(0)
  })

  it('takes 1D from the last bar itself, and the day from the last row (criterion 2)', () => {
    const rows = series(thirtyOneDays)
    const summary = summarizeStablecoinSeries(rows)
    const oneDay = summary.windows.find((window) => window.days === 1)!

    expect(oneDay.netFlowUsd).toBe(rows.at(-1)!.netFlowUsd)
    expect(summary.lastTradingDate).toBe(rows.at(-1)!.tradingDate)
    expect(summary.currentUsd).toBe(rows.at(-1)!.totalUsd)
  })

  it('has no input for the source prev-day/week/month fields at all (criterion 3)', () => {
    // 这条函数的入参只有逐日序列：源端那三个「上一日/上一周/上一月」字段改多离谱都进不来。
    // 逐点写出来是因为它守的是一条**结构**判据，不是某个数。
    expect(summarizeStablecoinSeries.length).toBe(1)
    expect(Object.keys(series(thirtyOneDays)[0]!)).toEqual(['tradingDate', 'netFlowUsd', 'totalUsd'])
  })

  it('refuses a window whose start day is missing instead of padding it (criterion 4)', () => {
    const rows = series(thirtyOneDays.slice(0, 30)) // 30 个点：30D 需要 31 个
    const summary = summarizeStablecoinSeries(rows)

    expect(summary.windows.map((window) => window.days)).toEqual([1, 7])
    expect(summary.windows.find((window) => window.days === 30)).toBeUndefined()
    // 更短：连 7D 也不给，但 1D 仍在。
    expect(summarizeStablecoinSeries(series(thirtyOneDays.slice(0, 7))).windows.map((window) => window.days)).toEqual([1])
    expect(summarizeStablecoinSeries(series(thirtyOneDays.slice(0, 1))).windows).toEqual([])
  })

  it('divides by the supply at the window start, not at its end (criterion 5)', () => {
    // 起点 1000M，30 天涨到 1300M：30D 净流 = +300M，分母是 1000M → +30%。
    // 若拿终点 1300M 做分母只会得到 +23.08%，这一条能把它红出来。
    const summary = summarizeStablecoinSeries(series(thirtyOneDays))
    const thirtyDay = summary.windows.find((window) => window.days === 30)!

    expect(thirtyDay.netFlowUsd).toBe(300_000_000)
    expect(thirtyDay.percent).toBeCloseTo(30, 10)
    expect(thirtyDay.percent).not.toBeCloseTo(300_000_000 / 1_300_000_000 * 100, 6)
  })

  it('keeps a negative window negative and its denominator on the start day', () => {
    const supplies = thirtyOneDays.map((value, index) => value - index * 20_000_000)
    const summary = summarizeStablecoinSeries(series(supplies))
    const sevenDay = summary.windows.find((window) => window.days === 7)!
    const start = supplies[supplies.length - 8]!

    expect(sevenDay.netFlowUsd).toBe(-70_000_000)
    expect(sevenDay.percent).toBeCloseTo(-70_000_000 / start * 100, 10)
  })
})