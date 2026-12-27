/**
 * 调用方叠加到行情 K 线主图上的只读规则层（例如交易厅的区间带/失效线/交易计划线/事件标记）。
 * 只追加 priceLine 与 series markers，不写库、不改 K 线、成交量或指标绘制。
 */
export type KlineOverlayMarkerPosition = 'aboveBar' | 'belowBar'
export type KlineOverlayMarkerShape = 'circle' | 'square' | 'arrowUp' | 'arrowDown'
export type KlineOverlayLineStyle = 'solid' | 'dashed' | 'dotted'

/** 一条调用方自定义的价格线；颜色/线型/标题都可覆盖默认值。 */
export type KlineOverlayPriceLine = Readonly<{
  price: number
  color?: string
  lineStyle?: KlineOverlayLineStyle
  title?: string
  axisLabelVisible?: boolean
}>

/** 数字是快捷写法（默认颜色/虚线），对象可指定颜色与线型。 */
export type KlineOverlayPriceLineInput = number | KlineOverlayPriceLine | null | undefined

/** 交易计划的计划入场线 / TP1 / TP2；缺省或 null 不画。 */
export type KlineOverlayPlanLines = Readonly<{
  entry?: KlineOverlayPriceLineInput
  tp1?: KlineOverlayPriceLineInput
  tp2?: KlineOverlayPriceLineInput
}>

export type KlineOverlayMarker = Readonly<{
  /** 调用方自己的标识（如规则 id），点击回调会原样带回；不传给图表插件。 */
  id?: string
  /** 标记落在哪根 K 线上：开盘时刻（毫秒 UTC，与 KlineBarValues.openMs 同口径）。 */
  time: number
  position: KlineOverlayMarkerPosition
  shape: KlineOverlayMarkerShape
  color: string
  text?: string
}>

export type KlineOverlays = Readonly<{
  /** 区间带的 [下沿, 上沿] 价格；null/缺省不画带。 */
  band?: readonly [number, number] | null
  /** 面积带横向起点（毫秒 UTC）；缺省从可视区左缘开始，一直画到主图右缘。 */
  bandFromMs?: number | null
  /** 失效线价格；null/缺省不画。 */
  invalidation?: number | KlineOverlayPriceLine | null
  /** 计划入场线（旧快捷字段，建议用 plan.entry）；退役时不画。 */
  entry?: KlineOverlayPriceLineInput
  /** 单止盈线（旧快捷字段，建议用 plan.tp1/plan.tp2）；退役时不画。 */
  takeProfit?: KlineOverlayPriceLineInput
  /** 计划入场线 / TP1 / TP2，可分别指定颜色与线型；退役时不画。 */
  plan?: KlineOverlayPlanLines
  /** 区间方向决定带/线用的主题色：阻力用 caution，支撑用 info。 */
  dir?: 'resistance' | 'support'
  /** 退役状态不画失效线/计划入场线/止盈线；缺省按活跃处理。 */
  status?: string
  /** 信号/状态 markers（突破/翻转/扫过/退役等），由调用方自行决定 shape/color/text。 */
  markers?: readonly KlineOverlayMarker[]
}>

/** 把数字快捷写法与对象写法统一成价格线；非法价格返回 null。 */
export function overlayPriceLineOf(input: KlineOverlayPriceLineInput): KlineOverlayPriceLine | null {
  if (input === null || input === undefined) return null
  if (typeof input === 'number') return Number.isFinite(input) ? { price: input } : null
  return Number.isFinite(input.price) ? input : null
}

export type KlineOverlayBar = Readonly<{ openMs: number; high: number; low: number }>
export type KlineOverlayPoint = Readonly<{ x: number; y: number }>

/**
 * 命中测试：点击位置是否落在某个 marker 的三角/短标签附近。
 * 仅按 marker 所在 K 线与上/下沿的像素位置做容差判断；多个命中取最近的一个。
 */
export function hitOverlayMarker(
  markers: readonly KlineOverlayMarker[],
  bars: readonly KlineOverlayBar[],
  point: KlineOverlayPoint,
  timeToX: (timeMs: number) => number | null,
  priceToY: (price: number) => number | null,
  tolerance = 28
): KlineOverlayMarker | undefined {
  let best: KlineOverlayMarker | undefined
  let bestDistance = Number.POSITIVE_INFINITY
  for (const marker of markers) {
    let bar = bars.find(item => item.openMs === marker.time)
    if (bar === undefined) {
      // 调用方给的是信号时刻而非整根开盘时刻时，落到最近的一根 K 线上做纵向定位。
      let nearestDistance = Number.POSITIVE_INFINITY
      for (const item of bars) {
        const distance = Math.abs(item.openMs - marker.time)
        if (distance < nearestDistance) {
          bar = item
          nearestDistance = distance
        }
      }
    }
    if (bar === undefined) continue
    const x = timeToX(marker.time)
    const edgeY = priceToY(marker.position === 'aboveBar' ? bar.high : bar.low)
    if (x === null || edgeY === null) continue
    const anchorY = marker.position === 'aboveBar' ? edgeY - 12 : edgeY + 12
    const dx = Math.abs(point.x - x)
    const dy = Math.abs(point.y - anchorY)
    if (dx > tolerance || dy > tolerance) continue
    const distance = dx * dx + dy * dy
    if (distance < bestDistance) {
      best = marker
      bestDistance = distance
    }
  }
  return best
}

/** 点击是否落在区间面积带内（用于打开规则抽屉/选中态）。 */
export function hitOverlayBand(
  overlays: Pick<KlineOverlays, 'band' | 'bandFromMs'>,
  point: KlineOverlayPoint,
  timeToX: (timeMs: number) => number | null,
  priceToY: (price: number) => number | null,
  paneWidth: number
): boolean {
  const band = overlays.band
  if (band === undefined || band === null || !(paneWidth > 0)) return false
  const [low, high] = band
  if (!Number.isFinite(low) || !Number.isFinite(high)) return false
  const highY = priceToY(Math.max(low, high))
  const lowY = priceToY(Math.min(low, high))
  if (highY === null || lowY === null) return false
  let left = 0
  if (overlays.bandFromMs !== undefined && overlays.bandFromMs !== null) {
    const coordinate = timeToX(overlays.bandFromMs)
    if (coordinate !== null) left = Math.max(0, Math.min(paneWidth, coordinate))
  }
  return point.x >= left && point.x <= paneWidth && point.y >= highY && point.y <= lowY
}
