import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  SeriesAttachedParameter,
  Time
} from 'lightweight-charts'

import type { KlineIndicatorPoint } from './klineIndicators'

type DrawTarget = Parameters<IPrimitivePaneRenderer['draw']>[0]

export type KlineBandCoordinate = Readonly<{ x: number; y: number }>

/** 把上/下轨按时间对齐成一条闭合带的边界点；缺值或坐标算不出来的点跳过。 */
export function bandFillBoundary(
  upper: readonly KlineIndicatorPoint[],
  lower: readonly KlineIndicatorPoint[],
  xOf: (time: number) => number | null,
  upperYOf: (value: number) => number | null,
  lowerYOf: (value: number) => number | null
): Readonly<{ upper: readonly KlineBandCoordinate[]; lower: readonly KlineBandCoordinate[] }> | null {
  const lowerByTime = new Map<number, number>()
  for (const point of lower) {
    if (point.value === null || !Number.isFinite(point.value)) continue
    lowerByTime.set(point.time, point.value)
  }
  const upperCoords: KlineBandCoordinate[] = []
  const lowerCoords: KlineBandCoordinate[] = []
  for (const point of upper) {
    if (point.value === null || !Number.isFinite(point.value)) continue
    const lowerValue = lowerByTime.get(point.time)
    if (lowerValue === undefined) continue
    const x = xOf(point.time)
    const upperY = upperYOf(point.value)
    const lowerY = lowerYOf(lowerValue)
    if (x === null || upperY === null || lowerY === null) continue
    upperCoords.push({ x, y: upperY })
    lowerCoords.push({ x, y: lowerY })
  }
  if (upperCoords.length < 2) return null
  return { upper: upperCoords, lower: lowerCoords }
}

/**
 * 两条线之间的半透明面积带（常用 BOLL 的上轨—下轨填充）。
 * 挂在价格图的一条线 series 上，跟随该 series 的价格轴与时间轴重绘。
 */
export class KlineBandFillPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | undefined
  private series: ISeriesApi<'Line'> | undefined
  private requestUpdate: (() => void) | undefined
  private upper: readonly KlineIndicatorPoint[] = []
  private lower: readonly KlineIndicatorPoint[] = []
  private color = ''
  private readonly views: readonly IPrimitivePaneView[] = [{
    zOrder: () => 'bottom',
    renderer: (): IPrimitivePaneRenderer => ({
      draw: (target: DrawTarget) => { this.draw(target) }
    })
  }]

  attached(param: SeriesAttachedParameter<Time>): void {
    this.chart = param.chart as IChartApi
    this.series = param.series as ISeriesApi<'Line'>
    this.requestUpdate = param.requestUpdate
  }

  detached(): void {
    this.chart = undefined
    this.series = undefined
    this.requestUpdate = undefined
  }

  updateAllViews(): void {
    // 每次绘制直接从当前数据换坐标，不需要缓存视图。
  }

  setData(
    upper: readonly KlineIndicatorPoint[],
    lower: readonly KlineIndicatorPoint[],
    color: string
  ): void {
    this.upper = upper
    this.lower = lower
    this.color = color
    this.requestUpdate?.()
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this.views
  }

  private draw(target: DrawTarget): void {
    const chart = this.chart
    const series = this.series
    if (chart === undefined || series === undefined || this.color === '') return
    const timeScale = chart.timeScale()
    target.useBitmapCoordinateSpace(({ context, horizontalPixelRatio, verticalPixelRatio }) => {
      const boundary = bandFillBoundary(
        this.upper,
        this.lower,
        time => timeScale.timeToCoordinate(time as Time),
        value => series.priceToCoordinate(value),
        value => series.priceToCoordinate(value)
      )
      if (boundary === null) return
      const upperCoords = boundary.upper.map(point => ({
        x: point.x * horizontalPixelRatio, y: point.y * verticalPixelRatio
      }))
      const lowerCoords = boundary.lower.map(point => ({
        x: point.x * horizontalPixelRatio, y: point.y * verticalPixelRatio
      }))
      context.save()
      context.globalAlpha = 0.12
      context.fillStyle = this.color
      context.beginPath()
      context.moveTo(upperCoords[0]!.x, upperCoords[0]!.y)
      for (let index = 1; index < upperCoords.length; index += 1) {
        context.lineTo(upperCoords[index]!.x, upperCoords[index]!.y)
      }
      for (let index = lowerCoords.length - 1; index >= 0; index -= 1) {
        context.lineTo(lowerCoords[index]!.x, lowerCoords[index]!.y)
      }
      context.closePath()
      context.fill()
      context.restore()
    })
  }
}
