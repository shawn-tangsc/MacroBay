import { footprintDensityPolicy, FootprintAsset, FootprintDensityResult, FootprintPriceBand } from '../../contracts/footprintDensity'
import type { LiquidationMapReferenceResult } from '../../contracts/liquidationMapReference'

/**
 * 足迹图（成交密集带）的几何（纯函数，无 React）。
 *
 * 读法只有一个：**主动买与主动卖按价格档横向排开**，谁在哪一档堆得多一眼能看出来。
 * 三条硬约束：
 * - 价格是纵轴、档为行，**价格高的在上**（与图上的价位直觉一致，行序不能反——v1 原型在这反过一次）；
 * - 买向右、卖向左，中轴是零；颜色只引用已进色板的涨跌 token（绿=买、红=卖），不新造色值；
 * - 「最粗带」按**买卖合计**定，横线标在它的价位上，并给一个价位标签。
 */
export type FootprintBox = Readonly<{ width: number; height: number; padding: Readonly<{ top: number; right: number; bottom: number; left: number }> }>

/**
 * 右边距放「最粗 …」那条标签：`最粗 44,400–44,700` 在 9px 等宽字体下约 94px，
 * 56 只够报价位数字，标签会被 SVG 视口裁掉（界面设计 2026-12-07 实测 41.9px 落在视口外）。
 * 112 = 94 文字 + 4 起点偏移 + 余量，标签留在 start 锚点，才不会压在买柱上。
 * 左边 56 给价格刻度（`61,500` 这类五位数）：刻度贴左、与上方持仓图同一侧，右侧只留标注；
 * 底部 32 给量轴（0 与两侧最大值 + 币种），否则横向量纲是空的，读者只能靠悬停猜。
 */
export const FOOTPRINT_BOX_PADDING = Object.freeze({ top: 10, right: 112, bottom: 32, left: 56 })

export type FootprintBar = Readonly<{
  lowPrice: number
  highPrice: number
  buyVolume: number
  sellVolume: number
  /** 行中心 y。 */
  y: number
  /** 行高（柱厚）。 */
  rowHeight: number
  /** 买柱右端、卖柱左端的 x。 */
  buyX: number
  sellX: number
}>

/**
 * 清算参考层的一条价格带（2026-12-07）：只取估算层里最密集的几个价位，各按该资产的采集档宽
 * 张开一条带——带宽用**同一把尺**，读者才能把它和足迹图的行对上。
 *
 * 这一层是**模型估算**，不是交易所强平数据：界面上必须带「估算」两字。原「永不进分析快照」
 * 已被用户同意的方向文档 d77c73e（2026-12-24，X4）作废：按估算 caveat 进分析快照。
 */
export type FootprintLiquidationBand = Readonly<{ lowPrice: number; highPrice: number; notionalUsd: number }>

/**
 * 估算层里最密集的 `count` 个独立价位簇 → 价格带（2026-12-07 真机：ETH 上出现 200 宽的带）。
 *
 * 三条约束，每条都对着一次真机错误：
 * - **宽度按资产**：档宽取该资产的采集档宽（BTC 300 / ETH 20，与足迹图同一把尺），
 *   不拿 BTC 的数去套 ETH；
 * - **互不相交**：按金额降序取，与已选簇重叠就并进去（金额相加），**并完超过上限就不并**——
 *   否则一条带会沿价格链一路吃掉整个区间；
 * - **上限保护**：单条带宽不得超过价格区间的 `maximumRangeShare`（默认 3%）。超了说明聚簇失效，
 *   这一档就不再长大，宁可只画一条真正的独立簇，也不凑第二条。
 */
/**
 * 清算层要叠哪几条带：**一处实现**，卡面与抽屉都读它。
 *
 * 单条带不得超过价格区间的 3%，但**不低于该资产自身的档宽**——20 美元的 ETH 档在 500 宽的区间里
 * 本来就占 4%，那是正常的一条，不是聚簇失效（真机那次是 203 宽、占 40%：沿价格链一路合并的结果）。
 */
export function footprintLiquidationBands(
  result: Extract<LiquidationMapReferenceResult, { state: 'available' }>,
  asset: FootprintAsset
): readonly FootprintLiquidationBand[] {
  const bandWidth = footprintDensityPolicy.bandWidth[asset]
  return liquidationOverlayBands(result.levels, bandWidth, {
    maximumBandWidth: Math.max(bandWidth, (result.rangeHigh - result.rangeLow) * 0.03)
  })
}

export function liquidationOverlayBands(
  levels: readonly Readonly<{ price: number; notionalUsd: number }>[],
  bandWidth: number,
  options: Readonly<{ count?: number; maximumBandWidth?: number }> = {}
): readonly FootprintLiquidationBand[] {
  const count = options.count ?? 2
  const maximumBandWidth = options.maximumBandWidth ?? Number.POSITIVE_INFINITY
  if (!(bandWidth > 0) || levels.length === 0) return Object.freeze([])
  const clusters: { lowPrice: number; highPrice: number; notionalUsd: number }[] = []
  for (const level of [...levels].sort((a, b) => b.notionalUsd - a.notionalUsd || a.price - b.price)) {
    const lowPrice = level.price - bandWidth / 2
    const highPrice = level.price + bandWidth / 2
    const hit = clusters.find((cluster) => lowPrice <= cluster.highPrice && highPrice >= cluster.lowPrice)
    if (hit !== undefined) {
      const merged = { low: Math.min(hit.lowPrice, lowPrice), high: Math.max(hit.highPrice, highPrice) }
      // 并进来会超过上限就不并：一条带吞掉整个区间比少画一条糟得多。
      if (merged.high - merged.low > maximumBandWidth) continue
      hit.lowPrice = merged.low
      hit.highPrice = merged.high
      hit.notionalUsd += level.notionalUsd
      continue
    }
    if (clusters.length >= count) continue
    clusters.push({ lowPrice, highPrice, notionalUsd: level.notionalUsd })
  }
  return Object.freeze(clusters
    .filter((cluster) => cluster.highPrice - cluster.lowPrice <= maximumBandWidth)
    .sort((a, b) => a.lowPrice - b.lowPrice)
    .map((cluster) => Object.freeze(cluster)))
}

/**
 * 绘图区保底宽度：再窄柱子就细到看不出形状（用户 2026-12-07 截图里「x 轴不见了」就是这条）。
 * 宽度不够时**先缩右标签区**，其次才动绘图区——标签是注释，柱子才是数据。
 */
export const FOOTPRINT_MINIMUM_PLOT_WIDTH = 160

export type FootprintPlot = Readonly<{
  bars: readonly FootprintBar[]
  /** 绘图区左右边界（价格刻度与量轴都按它排，不另外算一套）。 */
  plotLeft: number
  plotRight: number
  /** 右侧留给「最粗 / 清算 · 估算」标签的宽度：< 94 只能写短形式，< 40 就该收起。 */
  rightLabelRoom: number
  /** 叠在足迹图上的清算参考带（价格已换算成 y）；空数组表示这一层没开或没有档位。 */
  liquidationBands: readonly Readonly<{ lowPrice: number; highPrice: number; notionalUsd: number; y: number; height: number }>[]
  /** 中轴（零量）的 x。 */
  axisX: number
  /** 最粗带（买卖合计最大）那一档与它的横线 y 和标签文本。 */
  widest: Readonly<{ lowPrice: number; highPrice: number; y: number; volume: number }>
  /** 价格刻度（最高、中间、最低三档的价位），y 与文本一起给。 */
  priceTicks: readonly Readonly<{ y: number; price: number }>[]
  /** 量轴的上限（一侧的最大总量），底部刻度用它：0 / ±最大值。 */
  volumeMax: number
}>

/**
 * 一档的合计成交量；`-1` 的排序键用在「谁最粗」上（合计相等时取价格更高的那档，
 * 与图上从上往下的阅读顺序一致，避免同一输入两次画在不同行）。
 */
function totalOf(band: FootprintPriceBand): number {
  return band.buyVolume + band.sellVolume
}

export function footprintPlot(
  result: Extract<FootprintDensityResult, { state: 'available' }>,
  asset: FootprintAsset,
  box: FootprintBox,
  /** 清算参考层（可选）：给了就把价格轴撑到能容下这些带，这是打开清算层的代价。 */
  liquidation: readonly FootprintLiquidationBand[] = []
): FootprintPlot | undefined {
  const bands = result.bands[asset]
  if (bands.length === 0) return undefined
  const { width, height, padding } = box
  // 左边距要放得下五位数价位；窄画布时按比例收，但不低于 24。
  const left = Math.min(padding.left, Math.max(24, Math.floor(width * 0.22)))
  const available = Math.max(1, width - left)
  const labelRoom = Math.max(0, Math.min(padding.right, available - FOOTPRINT_MINIMUM_PLOT_WIDTH))
  const right = left + Math.max(1, available - labelRoom)
  const top = padding.top
  const bottom = Math.max(top + 1, height - padding.bottom)
  const axisX = left + (right - left) / 2

  // 价格高的在上：按 highPrice 降序。
  const ordered = [...bands].sort((a, b) => b.highPrice - a.highPrice)
  const maximum = Math.max(...ordered.map(totalOf))
  const scale = maximum === 0 ? 0 : (right - left) / 2 / maximum

  /**
   * y 由**价格**算，不是「第几行 × 行高」：打开清算层后价格轴要撑到带的位置，
   * 用行号排的话，带一落到足迹范围之外就没有位置可放。档宽固定，所以两者等距时结果一致。
   */
  const domainLow = Math.min(ordered.at(-1)!.lowPrice, ...liquidation.map((band) => band.lowPrice))
  const domainHigh = Math.max(ordered[0]!.highPrice, ...liquidation.map((band) => band.highPrice))
  const span = Math.max(1, domainHigh - domainLow)
  const yOf = (price: number) => bottom - ((price - domainLow) / span) * (bottom - top)
  const priceHeight = (lowPrice: number, highPrice: number) => Math.max(1, yOf(lowPrice) - yOf(highPrice) - 1)

  const bars: FootprintBar[] = ordered.map((band) => Object.freeze({
    lowPrice: band.lowPrice,
    highPrice: band.highPrice,
    buyVolume: band.buyVolume,
    sellVolume: band.sellVolume,
    y: (yOf(band.lowPrice) + yOf(band.highPrice)) / 2,
    // 行与行之间留一点缝，柱才数得清。
    rowHeight: priceHeight(band.lowPrice, band.highPrice),
    buyX: axisX + band.buyVolume * scale,
    sellX: axisX - band.sellVolume * scale
  }))

  const widestBand = ordered.reduce((best, band) => (totalOf(band) > totalOf(best) ? band : best), ordered[0]!)
  const widestY = (yOf(widestBand.lowPrice) + yOf(widestBand.highPrice)) / 2

  const liquidationBands = liquidation.map((band) => Object.freeze({
    lowPrice: band.lowPrice,
    highPrice: band.highPrice,
    notionalUsd: band.notionalUsd,
    y: yOf(band.highPrice),
    height: Math.max(1, yOf(band.lowPrice) - yOf(band.highPrice))
  }))

  const priceTicks = [ordered[0]!.highPrice, ordered[Math.floor(ordered.length / 2)]!.highPrice, ordered[ordered.length - 1]!.lowPrice]
    .map((price) => ({ price, y: yOf(price) }))

  return Object.freeze({
    bars: Object.freeze(bars),
    plotLeft: left,
    plotRight: right,
    rightLabelRoom: Math.max(0, width - right),
    liquidationBands: Object.freeze(liquidationBands),
    volumeMax: maximum,
    axisX,
    widest: Object.freeze({ lowPrice: widestBand.lowPrice, highPrice: widestBand.highPrice, y: widestY, volume: totalOf(widestBand) }),
    priceTicks: Object.freeze(priceTicks)
  })
}
