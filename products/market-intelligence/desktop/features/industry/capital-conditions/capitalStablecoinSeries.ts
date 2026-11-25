/**
 * 稳定币那三格（1D / 7D / 30D）与总供给，全部从**同一条逐日序列**算出来。
 *
 * 用户 2026-11-25 定稿的口径：
 * - 范围：全部美元稳定币（序列本身就是 `totalCirculatingUSD.peggedUSD`，与图上的柱子同一份）；
 * - 日界：完整 UTC 日，最后一根柱是最后一个完整日，不用「此刻」；
 * - 总供给：序列最后一天的值，不再取源端的 `circulating`；
 * - 1D/7D/30D：该序列最后 1/7/30 根柱之和；**百分比分母 = 窗口起点那天的供给**（不是终点）；
 * - 30D 要 31 个完整日，不足就是「数据不足」，不拿不足的天数去凑。
 *
 * 「柱之和」与「末值减起点值」在数学上是同一个数（净流就是相邻两天供给的差，望远镜求和）。
 * 用例把这个等式钉住：图上 7 根柱相加必须等于 7D 那格，逐分不差。
 */
export type StablecoinSeriesRow = Readonly<{ tradingDate: string; netFlowUsd: number; totalUsd: number }>

export const STABLECOIN_WINDOWS = [1, 7, 30] as const

export type StablecoinWindowDays = typeof STABLECOIN_WINDOWS[number]

export type StablecoinWindowAmount = Readonly<{
  days: StablecoinWindowDays
  /** 窗口内净流（正=净流入），美元。 */
  netFlowUsd: number
  /** 净流 ÷ 窗口**起点**那天的供给 × 100。 */
  percent: number
}>

export type StablecoinSeriesSummary = Readonly<{
  /** 序列最后一天的总供给；空序列时没有。 */
  currentUsd?: number
  /** 序列最后一个完整日；表里的「截至」与图末柱都用它。 */
  lastTradingDate?: string
  /** 只包含算得出来的窗口；不足天数的窗口不出现在这里（界面据此显示「数据不足」）。 */
  windows: readonly StablecoinWindowAmount[]
}>

export function summarizeStablecoinSeries(rows: readonly StablecoinSeriesRow[]): StablecoinSeriesSummary {
  const last = rows[rows.length - 1]
  if (!last) return { windows: [] }
  const windows: StablecoinWindowAmount[] = []
  for (const days of STABLECOIN_WINDOWS) {
    // 窗口要 days 根柱 + 起点那一天：少一天就不算。
    const start = rows[rows.length - 1 - days]
    if (rows.length < days + 1 || !start || !(start.totalUsd > 0)) continue
    const netFlowUsd = last.totalUsd - start.totalUsd
    windows.push({ days, netFlowUsd, percent: netFlowUsd / start.totalUsd * 100 })
  }
  return { currentUsd: last.totalUsd, lastTradingDate: last.tradingDate, windows }
}