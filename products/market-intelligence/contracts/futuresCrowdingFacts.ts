import type { FootprintPriceBand } from './footprintDensity'

/**
 * 分析快照读的那份「库快照」（2026-12-07）：**只读库、不现取**。
 * 分析运行期间去拉 0xRouter 会与界面抢那 10 次/60 秒的额度，而且快照不是「现看的图」，
 * 过期的就该记缺口，不该临时补一份新的进来。
 */
export type FuturesCrowdingSnapshotData = Readonly<{
  state: 'available' | 'empty' | 'unavailable'
  ratios?: Readonly<Partial<Record<'btc' | 'eth', Readonly<{
    observedAt: string
    topPositions: number
    topAccounts: number
    allAccounts: number
  }>>>>
  footprint?: Readonly<Partial<Record<'btc' | 'eth', Readonly<{
    lowPrice: number
    highPrice: number
    sharePercent: number
  }>>>>
}>

/**
 * 合约拥挤度进分析快照的七条 metric（2026-12-07，架构师定名）。
 *
 * 名字跟契约已有的词走（`longShortRatio`、`footprint`），不另造 `futures-ratio` 那套；
 * 单位后缀照仓里惯例带上（`-usd` / `-percent` / `-pct`），否则同一个数在两处会被读成两种量纲。
 *
 * 每条都按资产各出一条（subject `BTC` / `ETH`），所以七条 metric × 2 资产 = 14 条事实。
 */
export const FUTURES_CROWDING_FACT_METRICS = Object.freeze({
  /** 大户持仓比：结论句只许用这一条（另两条只在方向相反时并列）。 */
  ratioTopPositions: 'long-short-ratio-top-position',
  ratioTopAccounts: 'long-short-ratio-top-account',
  ratioAllAccounts: 'long-short-ratio-all-account',
  footprintDensestLowUsd: 'footprint-densest-low-usd',
  footprintDensestHighUsd: 'footprint-densest-high-usd',
  footprintDensestSharePercent: 'footprint-densest-share-percent',
  /** 正 = 现价在这条最密带**上方**，负 = 下方，0 = 就在带内。带符号，别丢正负。 */
  footprintDensestDistancePct: 'footprint-densest-distance-pct'
} as const)

/** 七条 metric（顺序 = 写作顺序：先多空比三条，再最密带四条）。 */
export const FUTURES_CROWDING_FACT_METRIC_LIST: readonly string[] = Object.freeze(Object.values(FUTURES_CROWDING_FACT_METRICS))

/**
 * 最密的那一档与它的占比。
 *
 * 占比 = 该档买卖合计 / 窗口内所有档的合计。分母为 0（全是空档）时不给占比——那说明这份载荷
 * 其实没有成交，占比 0 会被读成「这一带没量」而不是「这份数据没有量」。
 */
export function densestFootprintBand(bands: readonly FootprintPriceBand[]): Readonly<{
  band: FootprintPriceBand
  sharePercent: number
}> | undefined {
  if (bands.length === 0) return undefined
  const total = bands.reduce((sum, band) => sum + band.buyVolume + band.sellVolume, 0)
  if (!(total > 0)) return undefined
  const densest = bands.reduce(
    (best, band) => (band.buyVolume + band.sellVolume > best.buyVolume + best.sellVolume ? band : best),
    bands[0]!
  )
  return Object.freeze({
    band: densest,
    sharePercent: ((densest.buyVolume + densest.sellVolume) / total) * 100
  })
}

/**
 * 现价相对最密带的距离（%）：正 = 在带上方（上方套牢盘），负 = 在下方（下方承接），0 = 就在带内。
 * 分母用**离现价最近的那条边**：现价在带上方时除以带上沿，在下方时除以下沿，量纲才是「离这一带有多远」。
 */
export function footprintDistancePercent(price: number, lowPrice: number, highPrice: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0
  if (price > highPrice) return ((price - highPrice) / highPrice) * 100
  if (price < lowPrice) return ((price - lowPrice) / lowPrice) * 100
  return 0
}
