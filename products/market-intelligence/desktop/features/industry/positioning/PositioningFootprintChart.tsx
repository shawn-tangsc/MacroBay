import { useEffect, useRef, useState } from 'react'

import type { FootprintAsset, FootprintDensityResult } from '../../../../contracts/footprintDensity'
import { FOOTPRINT_BOX_PADDING, footprintPlot, type FootprintBox } from './positioningFootprintModel'
import type { PositioningPanelText } from './positioningText'

/**
 * 足迹图（成交密集带，2026-12-07）：价格纵轴、横向柱，买向右、卖向左。
 *
 * 绿色给主动买、红色给主动卖——用卡内既有涨跌 token，不新造色值；
 * 位置同时表达方向，色弱读者靠左右也能读。
 * 「最粗带」按买卖合计定，横线加价位标签；每根柱的 `<title>` 给出该价位的买卖量（悬停即读数）。
 */
export function PositioningFootprintChart({ result, asset, text }: Readonly<{
  result: Extract<FootprintDensityResult, { state: 'available' }>
  asset: FootprintAsset
  text: PositioningPanelText
}>): React.ReactElement {
  const [box, setBox] = useState<FootprintBox>({ width: 0, height: 0, padding: FOOTPRINT_BOX_PADDING })
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const node = ref.current
    if (node === null) return
    const measure = (): void => {
      setBox({ width: Math.round(node.clientWidth), height: Math.round(node.clientHeight), padding: FOOTPRINT_BOX_PADDING })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const plot = box.width > 0 && box.height > 0 ? footprintPlot(result, asset, box) : undefined
  const price = (value: number): string => Math.round(value).toLocaleString('en-US')
  const volume = (value: number): string => value >= 1_000 ? `${(value / 1_000).toFixed(1)}K` : value.toFixed(0)

  return <div className="mi-positioning-footprint" data-footprint-asset={asset}>
    <div className="mi-positioning-footprint__head">
      <span className="mi-positioning-footprint__title">{text.footprintTitle}</span>
      {/* 这图只画一个资产，行头必须写是哪一个——ETH 的档也取回来了，不写就分不清。 */}
      <span className="mi-positioning-footprint__asset">{text.assets[asset]}</span>
      <span className="mi-positioning-footprint__window">{text.footprintWindow}</span>
      <span className="mi-positioning-footprint__howto">{text.footprintHowTo}</span>
    </div>
    <div className="mi-positioning-footprint__plot" ref={ref}>
      {plot === undefined ? null : <svg width={box.width} height={box.height} role="img" aria-label={text.footprintChartAria}>
        <line className="mi-positioning-footprint__axis" x1={plot.axisX} x2={plot.axisX}
          y1={box.padding.top} y2={box.height - box.padding.bottom} />
        {plot.bars.map((bar) => (
          <g key={`${bar.lowPrice}-${bar.highPrice}`} data-band={`${bar.lowPrice}-${bar.highPrice}`}>
            <title>{`${price(bar.lowPrice)}–${price(bar.highPrice)} · ${text.footprintBuy} ${volume(bar.buyVolume)} · ${text.footprintSell} ${volume(bar.sellVolume)}`}</title>
            <rect className="mi-positioning-footprint__buy" x={plot.axisX} y={bar.y - bar.rowHeight / 2}
              width={Math.max(0, bar.buyX - plot.axisX)} height={bar.rowHeight} />
            <rect className="mi-positioning-footprint__sell" x={bar.sellX} y={bar.y - bar.rowHeight / 2}
              width={Math.max(0, plot.axisX - bar.sellX)} height={bar.rowHeight} />
          </g>
        ))}
        <line className="mi-positioning-footprint__widest" x1={box.padding.left} x2={box.width - box.padding.right}
          y1={plot.widest.y} y2={plot.widest.y} />
        <text className="mi-positioning-footprint__widest-label" x={box.width - box.padding.right + 4} y={plot.widest.y + 3}>
          {`${text.footprintWidest} ${price(plot.widest.lowPrice)}–${price(plot.widest.highPrice)}`}
        </text>
        {plot.priceTicks.map((tick) => (
          <text key={tick.price} className="mi-positioning-footprint__tick" x={box.width - box.padding.right + 4} y={tick.y}>
            {price(tick.price)}
          </text>
        ))}
      </svg>}
    </div>
  </div>
}
