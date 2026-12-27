import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  SeriesAttachedParameter,
  Time
} from 'lightweight-charts'

type DrawTarget = Parameters<IPrimitivePaneRenderer['draw']>[0]

/**
 * 交易厅规则区间的半透明面积带：纵向覆盖 [下沿, 上沿]，横向从带成立时刻（可选）或可视区起点
 * 一直到主图右缘。挂在主图 K 线 series 上，视觉在 K 线之下（不遮蜡烛）。
 */
export class KlineOverlayBandPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | undefined
  private series: ISeriesApi<'Candlestick'> | undefined
  private requestUpdate: (() => void) | undefined
  private band: readonly [number, number] | null = null
  private fromMs: number | null = null
  private color = ''
  private readonly views: readonly IPrimitivePaneView[] = [{
    zOrder: () => 'bottom',
    renderer: (): IPrimitivePaneRenderer => ({
      draw: (target: DrawTarget) => { this.draw(target) }
    })
  }]

  attached(param: SeriesAttachedParameter<Time>): void {
    this.chart = param.chart as IChartApi
    this.series = param.series as ISeriesApi<'Candlestick'>
    this.requestUpdate = param.requestUpdate
  }

  detached(): void {
    this.chart = undefined
    this.series = undefined
    this.requestUpdate = undefined
  }

  updateAllViews(): void {
    // 绘制时直接从当前数据换坐标，不需要缓存视图。
  }

  setData(band: readonly [number, number] | null, fromMs: number | null, color: string): void {
    this.band = band
    this.fromMs = fromMs
    this.color = color
    this.requestUpdate?.()
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this.views
  }

  private draw(target: DrawTarget): void {
    const chart = this.chart
    const series = this.series
    const band = this.band
    if (chart === undefined || series === undefined || band === null || this.color === '') return
    const [low, high] = band
    if (!Number.isFinite(low) || !Number.isFinite(high)) return
    const highY = series.priceToCoordinate(Math.max(low, high))
    const lowY = series.priceToCoordinate(Math.min(low, high))
    if (highY === null || lowY === null) return
    const right = chart.paneSize().width
    if (!(right > 0)) return
    let left = 0
    if (this.fromMs !== null && Number.isFinite(this.fromMs)) {
      const coordinate = chart.timeScale().timeToCoordinate(Math.floor(this.fromMs / 1000) as Time)
      if (coordinate !== null) left = Math.max(0, Math.min(right, coordinate))
    }
    if (!(right > left)) return
    target.useBitmapCoordinateSpace(({ context, horizontalPixelRatio, verticalPixelRatio }) => {
      const x = left * horizontalPixelRatio
      const width = (right - left) * horizontalPixelRatio
      const y = highY * verticalPixelRatio
      const height = (lowY - highY) * verticalPixelRatio
      if (!(width > 0) || !(height > 0)) return
      context.save()
      context.globalAlpha = 0.14
      context.fillStyle = this.color
      context.fillRect(x, y, width, height)
      context.restore()
    })
  }
}
