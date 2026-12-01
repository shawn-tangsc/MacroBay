/**
 * 稳定币的**一条**逐日序列，以及从它派生出来的全部读数。
 *
 * 用户 2026-11-25 / 2026-11-26 定的口径，四个面（卡片、简报、AI 上下文、稳定币更新通知）读同一份：
 * - 范围：全部美元稳定币（`totalCirculatingUSD.peggedUSD`）；
 * - 日界：完整 UTC 日，最后一个完整日就是最后一根柱，「此刻」不用；
 * - 总供给：序列最后一天的值；
 * - 1D/7D/30D：该序列最后 1/7/30 根柱之和；百分比分母是窗口**起点**那天的供给；
 * - 30D 要 31 根柱，不够就是没有这一格，不拿不足的天数凑。
 *
 * 净流就是相邻两天供给的差，所以「柱之和」与「末值减起点」是同一个望远镜和——本文件是这句话的
 * **唯一实现**：服务端拿它构造快照，渲染层拿它显示三格。任何地方再算一遍，就等着四条判据里
 * 那条「删掉派生应当四个面同时坏」变红。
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
  /** 序列最后一个完整日；「截至」与图末柱都用它。 */
  lastTradingDate?: string
  /** 只包含算得出来的窗口；不足天数的窗口不出现在这里。 */
  windows: readonly StablecoinWindowAmount[]
}>

/**
 * 任意天数窗口的净流：**净流与百分比只有这一处实现**。
 *
 * 根数是 **N + 1**：N 日窗口要「窗口起点那一天」+ N 根柱，少一根就是缺席（不是 0，也不是 NaN）。
 * 分母固定为**窗口起点那天的供给**，天数一视同仁——5 日与 30 日没有第二套算法。
 *
 * 为什么单独导出：有些规则要读的天数**不在卡片上**（资金面的方向翻转要 5 日累计）。
 * 让它们调这里，比给 `STABLECOIN_WINDOWS` 加一档安全——加档会让卡片按天数取字段的那处
 * 静默落进 30 日分支，凭空多出一格假读数。
 */
export function netFlowForWindow(
  rows: readonly StablecoinSeriesRow[],
  days: number
): Readonly<{ days: number; netFlowUsd: number; percent: number; startTotalUsd: number }> | undefined {
  if (!Number.isInteger(days) || days < 1) return undefined
  const last = rows[rows.length - 1]
  const start = rows[rows.length - 1 - days]
  if (rows.length < days + 1 || !last || !start || !(start.totalUsd > 0)) return undefined
  const netFlowUsd = last.totalUsd - start.totalUsd
  return Object.freeze({
    days,
    netFlowUsd,
    percent: netFlowUsd / start.totalUsd * 100,
    startTotalUsd: start.totalUsd
  })
}

export function summarizeStablecoinSeries(rows: readonly StablecoinSeriesRow[]): StablecoinSeriesSummary {
  const last = rows[rows.length - 1]
  if (!last) return { windows: [] }
  const windows: StablecoinWindowAmount[] = []
  for (const days of STABLECOIN_WINDOWS) {
    // 窗口要 days 根柱 + 起点那一天：少一天就不算（判据在 `netFlowForWindow` 里，只有一份）。
    const flow = netFlowForWindow(rows, days)
    if (flow === undefined) continue
    windows.push({ days, netFlowUsd: flow.netFlowUsd, percent: flow.percent })
  }
  return { currentUsd: last.totalUsd, lastTradingDate: last.tradingDate, windows }
}

/**
 * 服务端构造快照用的派生：字段名沿用旧契约（不动一大片消费者），语义由本文件钉死。
 * 窗口不足时对应字段**缺席**——消费者显示「暂时读不到」，不许拿旧算法或不足的天数顶上。
 *
 * **`core` 是旧名，别再按名字猜范围**：`coreCurrentUsd` 现在是「全部美元稳定币的总供给」，不是
 * 「USDT + USDC 这两只核心资产」。`coreStablecoinIdentityPolicy` 里那两只只剩**身份校验**的用途
 * （少一只、重复、换锚就是另一个源，判这一版不可用），数字一个都不从那里取。统一之前它确实是两只的
 * 源端锚点差（0.4.5 及以前），所以字段名留了下来；改名要动一大片消费者，另议。
 */
export type StablecoinSeriesSnapshot = Readonly<{
  coreCurrentUsd: number
  change1dUsd?: number
  change1dPercent?: number
  change7dUsd?: number
  change7dPercent?: number
  change30dUsd?: number
  change30dPercent?: number
}>

export function snapshotFromStablecoinSeries(rows: readonly StablecoinSeriesRow[]): StablecoinSeriesSnapshot | undefined {
  const summary = summarizeStablecoinSeries(rows)
  if (summary.currentUsd === undefined) return undefined
  const of = (days: StablecoinWindowDays) => summary.windows.find((window) => window.days === days)
  const rate = (days: StablecoinWindowDays): Readonly<{ change?: number; percent?: number }> => {
    const window = of(days)
    return window === undefined ? {} : { change: window.netFlowUsd, percent: window.percent }
  }
  const day = rate(1)
  const week = rate(7)
  const month = rate(30)
  return Object.freeze({
    coreCurrentUsd: summary.currentUsd,
    ...(day.change === undefined ? {} : { change1dUsd: day.change, change1dPercent: day.percent as number }),
    ...(week.change === undefined ? {} : { change7dUsd: week.change, change7dPercent: week.percent as number }),
    ...(month.change === undefined ? {} : { change30dUsd: month.change, change30dPercent: month.percent as number })
  })
}
