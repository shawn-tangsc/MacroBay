import type { FootprintAsset, FootprintDensityResult, FootprintPriceBand } from '../../../../contracts/footprintDensity'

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
 */
export const FOOTPRINT_BOX_PADDING = Object.freeze({ top: 10, right: 112, bottom: 16, left: 8 })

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

export type FootprintPlot = Readonly<{
  bars: readonly FootprintBar[]
  /** 中轴（零量）的 x。 */
  axisX: number
  /** 最粗带（买卖合计最大）那一档与它的横线 y 和标签文本。 */
  widest: Readonly<{ lowPrice: number; highPrice: number; y: number; volume: number }>
  /** 价格刻度（最高、中间、最低三档的价位），y 与文本一起给。 */
  priceTicks: readonly Readonly<{ y: number; price: number }>[]
}>

/**
 * 一档的合计成交量；`-1` 的排序键用在「谁最粗」上（合计相等时取价格更高的那档，
 * 与图上从上往下的阅读顺序一致，避免同一输入两次画在不同行）。
 */
function totalOf(band: FootprintPriceBand): number {
  return band.buyVolume + band.sellVolume
}

export function footprintPlot(result: Extract<FootprintDensityResult, { state: 'available' }>, asset: FootprintAsset, box: FootprintBox): FootprintPlot | undefined {
  const bands = result.bands[asset]
  if (bands.length === 0) return undefined
  const { width, height, padding } = box
  const left = padding.left
  const right = Math.max(left + 1, width - padding.right)
  const top = padding.top
  const bottom = Math.max(top + 1, height - padding.bottom)
  const axisX = left + (right - left) / 2

  // 价格高的在上：按 highPrice 降序。
  const ordered = [...bands].sort((a, b) => b.highPrice - a.highPrice)
  const rowHeight = (bottom - top) / ordered.length
  const maximum = Math.max(...ordered.map(totalOf))
  const scale = maximum === 0 ? 0 : (right - left) / 2 / maximum

  const bars: FootprintBar[] = ordered.map((band, index) => {
    const y = top + index * rowHeight + rowHeight / 2
    return Object.freeze({
      lowPrice: band.lowPrice,
      highPrice: band.highPrice,
      buyVolume: band.buyVolume,
      sellVolume: band.sellVolume,
      y,
      // 行与行之间留一点缝，柱才数得清。
      rowHeight: Math.max(1, rowHeight - 1),
      buyX: axisX + band.buyVolume * scale,
      sellX: axisX - band.sellVolume * scale
    })
  })

  const widestBand = ordered.reduce((best, band) => (totalOf(band) > totalOf(best) ? band : best), ordered[0]!)
  const widestY = top + ordered.indexOf(widestBand) * rowHeight + rowHeight / 2

  const priceTicks = [ordered[0]!.highPrice, ordered[Math.floor(ordered.length / 2)]!.highPrice, ordered[ordered.length - 1]!.lowPrice]
    .map((price, index) => ({ price, y: top + (index / 2) * (bottom - top) }))

  return Object.freeze({
    bars: Object.freeze(bars),
    axisX,
    widest: Object.freeze({ lowPrice: widestBand.lowPrice, highPrice: widestBand.highPrice, y: widestY, volume: totalOf(widestBand) }),
    priceTicks: Object.freeze(priceTicks)
  })
}
