import { useEffect, useRef, useState } from 'react'

import { formatShellClock, formatShellTimeZoneLabel } from '@platform/ui/time/shellTimeFormat'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { Segmented } from '@platform/ui/components/segmented'

import { useProductTextKey } from '../../../shared/i18n/productTextKey'

import type { LongShortRatioResult } from '../../../../contracts/longShortRatio'
import { RATIO_BOX_PADDING, RATIO_SERIES_STYLE, ratioPlot, type RatioBox } from './positioningRatioModel'
import type { PositioningPanelText } from './positioningText'

/**
 * 多空比三条线（2026-12-07）：固定近 7 天、1 小时一点。
 *
 * 只画 `available` 的数据——三态（未配置/空/读不到）由调用点判定，图不自己长一套空态。
 * 三条线共用**一个** y 轴（都是比值），`1.0` 是平衡线；线型与线宽按 v3（主判据实线 2px，
 * 另两条 1.35px 虚线/点线），颜色只引用已进色板的 `--ratio-1|2|3`。
 */
export function PositioningRatioChart({ result, text, asset, onAssetChange }: Readonly<{
  result: Extract<LongShortRatioResult, { state: 'available' }>
  text: PositioningPanelText
  /** 看哪个资产：切换状态住面板内（不是 dashboard 传下来的），图只负责显示与回调。 */
  asset: 'btc' | 'eth'
  onAssetChange: (asset: 'btc' | 'eth') => void
}>): React.ReactElement {
  const resolveText = useProductTextKey()
  const [box, setBox] = useState<RatioBox>({ width: 0, height: 0, padding: RATIO_BOX_PADDING })
  const ref = useRef<HTMLDivElement>(null)
  const timeZone = useShellTimeZone()

  // 按容器的真实像素排：不拿固定 viewBox 缩放（那会把字缩小）。
  useEffect(() => {
    const node = ref.current
    if (node === null) return
    const measure = (): void => {
      setBox({ width: Math.round(node.clientWidth), height: Math.round(node.clientHeight), padding: RATIO_BOX_PADDING })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const plot = box.width > 0 && box.height > 0 ? ratioPlot(result, box) : undefined
  const clock = (instant: string): string => formatShellClock(instant, { timeZone }) ?? instant
  const zoneLabel = formatShellTimeZoneLabel(timeZone)

  return <div className="mi-positioning-ratio" data-ratio-asset={result.asset}>
    <div className="mi-positioning-ratio__head">
      <span className="mi-positioning-ratio__title">{text.ratioTitle}</span>
      {/* 行头写清这三条线是谁的，并给切换：足迹图那一行有 BTC/ETH，这一行也该有
          （用户 2026-12-07：「这里没有 ETH 吗？」）。 */}
      <Segmented
        items={[
          { value: 'btc', labelKey: 'pages.intelligence.portal.dashboard.positioning.assets.btc' },
          { value: 'eth', labelKey: 'pages.intelligence.portal.dashboard.positioning.assets.eth' }
        ]}
        value={asset}
        onChange={(value) => onAssetChange(value === 'eth' ? 'eth' : 'btc')}
        ariaLabelKey="pages.intelligence.portal.dashboard.positioning.ratioAssetGroup"
        resolveText={resolveText} />
      <span className="mi-positioning-ratio__window">{text.ratioWindow}</span>
      <ul className="mi-positioning-ratio__legend">
        {RATIO_SERIES_STYLE.map((style) => (
          <li key={style.id} data-series={style.id}>
            <i data-dash={style.dashStyle} style={{ background: style.colorVar }} aria-hidden="true" />
            {text.ratioSeries[style.id]}
          </li>
        ))}
      </ul>
    </div>
    <div className="mi-positioning-ratio__plot" ref={ref}>
      {plot === undefined ? null : <svg width={box.width} height={box.height} role="img" aria-label={text.ratioChartAria}>
        <line className="mi-positioning-ratio__balance" x1={box.padding.left} x2={box.width - box.padding.right}
          y1={plot.balanceY} y2={plot.balanceY} />
        {/* y 标签一起排（模型已按 14px 最小间距筛过）：1.0 是基准、永远在；数值档挤了就让位。 */}
        {plot.yLabels.map((label) => (
          <text key={`${label.kind}-${label.y}`}
            className={label.kind === 'balance' ? 'mi-positioning-ratio__balance-label' : 'mi-positioning-ratio__tick'}
            x={box.padding.left - 6} y={label.y + 3} textAnchor="end"
            data-y-label={label.kind}>
            {label.kind === 'balance' ? text.ratioBalance : label.label}
          </text>
        ))}
        {RATIO_SERIES_STYLE.map((style) => plot.segments[style.id].map((d, index) => (
          <path key={`${style.id}-${index}`} d={d} fill="none" stroke={style.colorVar}
            strokeWidth={style.strokeWidth} strokeDasharray={style.dash} strokeLinecap="round" data-series={style.id} />
        )))}
        {plot.ticks.map((tick, index) => (
          <text key={tick.at} className="mi-positioning-ratio__tick" x={tick.x} y={box.height - 4}
            textAnchor={index === 0 ? 'start' : index === plot.ticks.length - 1 ? 'end' : 'middle'}>
            {clock(tick.at)}
          </text>
        ))}
      </svg>}
    </div>
    <p className="mi-positioning-ratio__zone">{zoneLabel}</p>
  </div>
}
