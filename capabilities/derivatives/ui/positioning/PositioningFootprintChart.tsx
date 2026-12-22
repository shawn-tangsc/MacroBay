import { useEffect, useRef, useState } from 'react'

import type { FootprintAsset, FootprintDensityResult } from '../../contracts/footprintDensity'
import {
  FOOTPRINT_BOX_PADDING, footprintPlot, type FootprintBox, type FootprintLiquidationBand
} from './positioningFootprintModel'
import type { PositioningPanelText } from './positioningText'

/**
 * 足迹图（成交密集带，2026-12-07）：价格纵轴、横向柱，买向右、卖向左。
 *
 * 绿色给主动买、红色给主动卖——用卡内既有涨跌 token，不新造色值；
 * 位置同时表达方向，色弱读者靠左右也能读。
 * 「最粗带」按买卖合计定，横线加价位标签；每根柱的 `<title>` 给出该价位的买卖量（悬停即读数）。
 *
 * **行头不在这里**：资产切换与「清算层」开关要在读取失败时也点得动，所以它们住在卡片那一行，
 * 这里只画图。叠加的清算带也是**估算**（`--mi-dashboard-caution`），标签必须带「估算」两字。
 */
/**
 * 右侧标注区的两档阈值（2026-12-07 界面设计实测）：
 * - `full`：`最粗 44,400–44,700` 用 9px 等宽字体实测 93.86px，加 4px 起点偏移 → 98；
 * - `compact`：`最粗 44,700` 实测 55.9px，加 4px → 60。
 * 低于实测值就会裁字，所以这两个数是**测量结果**，不是拍的。
 */
export const FOOTPRINT_LABEL_ROOM = Object.freeze({ full: 98, compact: 60 })

export function PositioningFootprintChart({ result, asset, text, liquidationBands }: Readonly<{
  result: Extract<FootprintDensityResult, { state: 'available' }>
  asset: FootprintAsset
  text: PositioningPanelText
  /** 清算参考层：空数组 = 这一层没开或没有档位，图按原价轴画。 */
  liquidationBands?: readonly FootprintLiquidationBand[]
}>): React.ReactElement {
  const [box, setBox] = useState<FootprintBox>({ width: 0, height: 0, padding: FOOTPRINT_BOX_PADDING })
  const [hover, setHover] = useState<Readonly<{ index: number; left: number; top: number }> | undefined>(undefined)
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

  const plot = box.width > 0 && box.height > 0
    ? footprintPlot(result, asset, box, liquidationBands ?? [])
    : undefined
  const price = (value: number): string => Math.round(value).toLocaleString('en-US')
  const volume = (value: number): string => value >= 1_000 ? `${(value / 1_000).toFixed(1)}K` : value.toFixed(0)
  /**
   * 右侧只放标注（最粗 / 清算 · 估算）；价格刻度贴左，与上方持仓图同一侧。
   * 斜率不够时**先缩标注**：完整区间串要 98px（94 文字 + 4 起点偏移），只剩 60px 就只写价位数字
   * （`最粗 44,700` 实测 55.9px），连 60px 都没有就收起图上长标注
   * ——注释让位给数据，不许反过来把绘图区挤成一条线（用户 2026-12-07 截图）。
   */
  const labelMode = plot === undefined
    ? 'hidden'
    : plot.rightLabelRoom >= FOOTPRINT_LABEL_ROOM.full
      ? 'full'
      : plot.rightLabelRoom >= FOOTPRINT_LABEL_ROOM.compact ? 'compact' : 'hidden'
  const labelX = (plot?.plotRight ?? box.width - box.padding.right) + 4
  const priceTickX = plot === undefined ? box.padding.left - 6 : plot.plotLeft - 6
  const volumeTickY = box.height - box.padding.bottom + 14
  const unit = text.assets[asset]

  const hoveredBar = plot === undefined || hover === undefined ? undefined : plot.bars[hover.index]
  return <div className="mi-positioning-footprint" data-footprint-asset={asset}>
    <div className="mi-positioning-footprint__plot" ref={ref}
      onPointerMove={(event) => {
        if (plot === undefined) return
        const rect = ref.current?.getBoundingClientRect()
        if (!rect || !(rect.width > 0) || !(rect.height > 0)) return
        const localY = event.clientY - rect.top
        let best = 0
        for (let index = 1; index < plot.bars.length; index += 1) {
          if (Math.abs(plot.bars[index]!.y - localY) < Math.abs(plot.bars[best]!.y - localY)) best = index
        }
        setHover({ index: best, left: event.clientX - rect.left, top: event.clientY - rect.top })
      }}
      onPointerLeave={() => { setHover(undefined) }}>
      {plot === undefined ? null : <svg width={box.width} height={box.height} role="img" aria-label={text.footprintChartAria}>
        {/* 清算参考带画在柱下面：它是背景层，读者先看成交，再看它盖在哪一带。 */}
        {plot.liquidationBands.map((band) => (
          <g key={`liq-${band.lowPrice}-${band.highPrice}`} data-liquidation-band={`${band.lowPrice}-${band.highPrice}`}>
            <rect className="mi-positioning-footprint__liquidation" x={box.padding.left}
              y={band.y} width={Math.max(0, box.width - box.padding.right - box.padding.left)} height={band.height}>
              <title>{`${price(band.lowPrice)}–${price(band.highPrice)} · ${text.liquidationEstimated}`}</title>
            </rect>
            {labelMode === 'hidden' ? null : (
              <text className="mi-positioning-footprint__liquidation-label" x={labelX} y={band.y + band.height / 2 + 3}>
                {labelMode === 'full'
                  ? `${price(band.lowPrice)}–${price(band.highPrice)} · ${text.liquidationEstimated}`
                  : `${price(band.highPrice)} · ${text.liquidationEstimated}`}
              </text>
            )}
          </g>
        ))}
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
        {labelMode === 'hidden' ? null : (
          <text className="mi-positioning-footprint__widest-label" x={labelX} y={plot.widest.y + 3}>
            {labelMode === 'full'
              ? `${text.footprintWidest} ${price(plot.widest.lowPrice)}–${price(plot.widest.highPrice)}`
              : `${text.footprintWidest} ${price(plot.widest.highPrice)}`}
          </text>
        )}
        {plot.priceTicks.map((tick) => (
          <text key={tick.price} className="mi-positioning-footprint__tick" x={priceTickX} y={tick.y}
            textAnchor="end">
            {price(tick.price)}
          </text>
        ))}
        {/* 量轴：0 在中轴，两侧各是这一侧的最大总量，单位写清是哪个币。
            没有它，横向量纲全靠悬停猜（用户 2026-12-07 当场问「x 轴为什么放在右边」）。 */}
        <g className="mi-positioning-footprint__volume-axis">
          <text className="mi-positioning-footprint__volume-tick" data-volume-tick="sell"
            x={plot.plotLeft} y={volumeTickY} textAnchor="start">
            {`${volume(plot.volumeMax)} ${unit}`}
          </text>
          <text className="mi-positioning-footprint__volume-tick" data-volume-tick="zero"
            x={plot.axisX} y={volumeTickY} textAnchor="middle">{`0 ${unit}`}</text>
          <text className="mi-positioning-footprint__volume-tick" data-volume-tick="buy"
            x={plot.plotRight} y={volumeTickY} textAnchor="end">
            {`${volume(plot.volumeMax)} ${unit}`}
          </text>
        </g>
        {hoveredBar === undefined ? null : (
          <line className="mi-positioning-footprint__crosshair" x1={box.padding.left}
            x2={box.width - box.padding.right} y1={hoveredBar.y} y2={hoveredBar.y} />
        )}
      </svg>}
      {hover === undefined || hoveredBar === undefined ? null : (
        <div className="mi-positioning-footprint__readout" data-footprint-readout={`${hoveredBar.lowPrice}-${hoveredBar.highPrice}`}
          style={{ left: Math.max(8, Math.min(box.width - 176, hover.left + 12)), top: 6 }}>
          <b>{`${price(hoveredBar.lowPrice)}–${price(hoveredBar.highPrice)}`}</b>
          <span>{`${text.footprintBuy} ${volume(hoveredBar.buyVolume)}`}</span>
          <span>{`${text.footprintSell} ${volume(hoveredBar.sellVolume)}`}</span>
        </div>
      )}
    </div>
  </div>
}
