import { describe, expect, it } from 'vitest'

import {
  netFlowForWindow,
  snapshotFromStablecoinSeries,
  summarizeStablecoinSeries,
  STABLECOIN_WINDOWS,
  type StablecoinSeriesRow
} from './stablecoinDailySeries'

/**
 * 这条序列的窗口算术**只有一处实现**（`netFlowForWindow`），卡片、日报事实、AI 上下文、
 * 稳定币更新通知四个面都从它派生。这些用例钉三件事：
 *
 * 1. 重构（把求和抽出来）**没有改过一个数**——1/7/30 三格是逐字相等的定值，不是「差不多」；
 * 2. 5 日能算，但**不进卡片**：`STABLECOIN_WINDOWS` 是卡片那三格的清单，加档会让
 *    `capitalConditionsModel.ts` 的天数分支静默落进 30 日，凭空多出一格假读数；
 * 3. 根数不足就是**缺席**，不是 0、不是 NaN——「数据还没到」与「净流为零」是两件事。
 */
const TOTALS = [
  300_000_000_000, 299_400_000_000, 299_800_000_000, 300_100_000_000, 299_200_000_000,
  298_600_000_000, 299_000_000_000, 298_200_000_000, 297_500_000_000, 297_900_000_000,
  298_300_000_000, 297_600_000_000, 296_800_000_000, 296_100_000_000, 296_500_000_000,
  295_700_000_000, 295_000_000_000, 294_400_000_000, 294_800_000_000, 294_000_000_000,
  293_300_000_000, 292_700_000_000, 292_000_000_000, 291_400_000_000, 290_600_000_000,
  289_900_000_000, 289_300_000_000, 288_700_000_000, 288_100_000_000, 288_600_000_000,
  288_000_000_000
]

/** 31 个完整日（2026-10-01..2026-10-31），30 日窗口正好够。 */
function series(totals: readonly number[] = TOTALS): StablecoinSeriesRow[] {
  return totals.map((totalUsd, index) => ({
    tradingDate: new Date(Date.UTC(2026, 9, 1 + index)).toISOString().slice(0, 10),
    netFlowUsd: index === 0 ? 0 : totalUsd - totals[index - 1]!,
    totalUsd
  }))
}

describe('窗口净流：一处实现，四个面共用', () => {
  it('1/7/30 三个窗口逐字不变（抽函数前后同一组数）', () => {
    expect(summarizeStablecoinSeries(series()).windows).toEqual([
      { days: 1, netFlowUsd: -600_000_000, percent: -0.2079002079002079 },
      { days: 7, netFlowUsd: -3_400_000_000, percent: -1.1667810569663692 },
      { days: 30, netFlowUsd: -12_000_000_000, percent: -4 }
    ])
  })

  it('快照那四条事实与同一组数逐字一致', () => {
    expect(snapshotFromStablecoinSeries(series())).toEqual({
      coreCurrentUsd: 288_000_000_000,
      change1dUsd: -600_000_000,
      change1dPercent: -0.2079002079002079,
      change7dUsd: -3_400_000_000,
      change7dPercent: -1.1667810569663692,
      change30dUsd: -12_000_000_000,
      change30dPercent: -4
    })
  })

  it('summary 每格与 netFlowForWindow 完全相等：不是两份算法凑巧一致', () => {
    const rows = series()
    for (const window of summarizeStablecoinSeries(rows).windows) {
      const direct = netFlowForWindow(rows, window.days)!
      expect(window.netFlowUsd).toBe(direct.netFlowUsd)
      expect(window.percent).toBe(direct.percent)
      expect(direct.startTotalUsd).toBe(rows[rows.length - 1 - window.days]!.totalUsd)
    }
  })

  it('5 日能算出来，但不出现在卡片的窗口清单里', () => {
    expect(netFlowForWindow(series(), 5)).toEqual({
      days: 5,
      netFlowUsd: -1_900_000_000,
      percent: -0.6553984132459468,
      startTotalUsd: 289_900_000_000
    })
    expect(summarizeStablecoinSeries(series()).windows.map((window) => window.days)).toEqual([1, 7, 30])
    expect(STABLECOIN_WINDOWS).toEqual([1, 7, 30])
  })

  it('根数不足就缺席：不是 0、不是 NaN', () => {
    const short = series(TOTALS.slice(0, 5))
    expect(netFlowForWindow(short, 5)).toBeUndefined()
    // 5 根柱只够 1 日那一格（要 2 根），7 日要 8 根、30 日要 31 根。
    expect(summarizeStablecoinSeries(short).windows.map((window) => window.days)).toEqual([1])
  })

  it('N 日窗口要 N+1 根柱：7 根柱时 7 日那一格还没有', () => {
    const sevenRows = series(TOTALS.slice(0, 7))
    expect(netFlowForWindow(sevenRows, 7)).toBeUndefined()
    expect(netFlowForWindow(sevenRows, 6)).toBeDefined()
    expect(summarizeStablecoinSeries(series(TOTALS.slice(0, 8))).windows.map((window) => window.days)).toEqual([1, 7])
  })

  it('起点供给为 0 时这一格不算（不产生 Infinity 或 NaN）', () => {
    const rows: StablecoinSeriesRow[] = [
      { tradingDate: '2026-10-01', netFlowUsd: 0, totalUsd: 0 },
      { tradingDate: '2026-10-02', netFlowUsd: 100, totalUsd: 100 }
    ]
    expect(netFlowForWindow(rows, 1)).toBeUndefined()
    expect(summarizeStablecoinSeries(rows).windows).toEqual([])
  })

  it('天数不合法（0、负数、小数、NaN）返回缺席，不去猜一个窗口', () => {
    const rows = series()
    for (const days of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(netFlowForWindow(rows, days)).toBeUndefined()
    }
  })

  it('空序列：没有总供给、没有任何窗口', () => {
    expect(summarizeStablecoinSeries([])).toEqual({ windows: [] })
    expect(snapshotFromStablecoinSeries([])).toBeUndefined()
  })
})
