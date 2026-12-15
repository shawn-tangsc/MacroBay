import { useEffect, useLayoutEffect, useRef, useState } from 'react'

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
/**
 * 多空比图（2026-12-07）：三条线 + 1.0 基准 + **悬停/键盘读数**。
 *
 * 悬停与键盘是同一份状态（选中第几个点）：`pointermove` 与左右方向键都只改这个下标，
 * 十字线与浮层都从它渲染——两套交互各写一份，迟早会各说各话。
 * 浮层贴在选中点的另一侧（点靠右就贴左），不遮住正在读的那一点。
 */
export function PositioningRatioChart({ result, text, asset, onAssetChange, compact = false }: Readonly<{
  result: Extract<LongShortRatioResult, { state: 'available' }>
  text: PositioningPanelText
  /** 看哪个资产：切换状态住面板内（不是 dashboard 传下来的），图只负责显示与回调。 */
  asset: 'btc' | 'eth'
  onAssetChange: (asset: 'btc' | 'eth') => void
  /**
   * 抽屉里那版（2026-12-09）：段头已经有标题与「怎么看」，组件自己那套标题/说明/资产切换
   * 再画一遍就是串行重复。`compact` 只留窗口说明与图例，图本身与页面那版完全一样。
   */
  compact?: boolean
}>): React.ReactElement {
  const resolveText = useProductTextKey()
  const [box, setBox] = useState<RatioBox>({ width: 0, height: 0, padding: RATIO_BOX_PADDING })
  const ref = useRef<HTMLDivElement>(null)
  const timeZone = useShellTimeZone()
  const [activeIndex, setActiveIndex] = useState<number | undefined>(undefined)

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
  const samples = plot?.samples ?? []
  const active = activeIndex === undefined ? undefined : samples[activeIndex]
  /** 浮层贴着哪一点：用这条竖线上最靠上的那个点做锚，三个点都看得见。 */
  const anchorY = active === undefined
    ? 0
    : Math.min(...RATIO_SERIES_STYLE.map((style) => active.y[style.id]).filter((y): y is number => y !== undefined))
  /**
   * 浮层定位（2026-12-07 真机：浮层跑到卡片顶部、盖住观测时间与上面那张图——因为它是
   * 相对**整卡**算的）。现在一律相对多空比这张图：
   * - 与选中点至少留 `READOUT_GAP`：默认在点的右上方，靠右翻到左侧、靠上翻到下方；
   * - 最后再夹进图自己的包围盒，任何情况下不许压到别的图或行头。
   * 键盘与鼠标共用这一份坐标（`active` 就是唯一来源）。
   */
  /**
   * 浮层尺寸**量出来**，不拿估算常量：中文三行和英文三行宽度差很多，写死就会在英文下贴边裁字。
   * 两个常量只在首帧（还没量到）时兜底，量到后立即用真值。
   */
  const READOUT_FALLBACK: Readonly<{ width: number; height: number }> = Object.freeze({ width: 176, height: 76 })
  const READOUT_GAP = 12
  const readoutRef = useRef<HTMLDivElement>(null)
  const [readoutSize, setReadoutSize] = useState<Readonly<{ width: number; height: number }>>(READOUT_FALLBACK)
  useLayoutEffect(() => {
    const node = readoutRef.current
    if (node === null) { setReadoutSize(READOUT_FALLBACK); return }
    const measure = (): void => {
      const width = node.offsetWidth
      const height = node.offsetHeight
      if (width > 0 && height > 0) setReadoutSize({ width, height })
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(node)
    return () => { observer?.disconnect() }
  }, [activeIndex, asset])
  const placeReadout = (point: Readonly<{ x: number; y: number }>): Readonly<{ left: number; top: number }> => {
    const { width, height } = readoutSize
    const left = point.x + READOUT_GAP + width <= box.width
      ? point.x + READOUT_GAP
      : point.x - READOUT_GAP - width
    const above = point.y - READOUT_GAP - height
    const top = above >= 0 ? above : point.y + READOUT_GAP
    return {
      left: Math.max(0, Math.min(left, box.width - width)),
      top: Math.max(0, Math.min(top, box.height - height))
    }
  }
  /** 指针位置 → 最近的那个时间点（按 x 找，不按 index 猜）。 */
  const pickNearest = (clientX: number): void => {
    const node = ref.current
    if (node === null || plot === undefined || samples.length === 0) return
    const rect = node.getBoundingClientRect()
    const x = clientX - rect.left
    let best = 0
    for (let index = 1; index < samples.length; index += 1) {
      if (Math.abs(samples[index]!.x - x) < Math.abs(samples[best]!.x - x)) best = index
    }
    setActiveIndex(best)
  }

  return <div className="mi-positioning-ratio" data-ratio-asset={result.asset}
    data-compact={compact ? '1' : undefined}>
    <div className="mi-positioning-ratio__head">
      {compact ? null : <span className="mi-positioning-ratio__title">{text.ratioTitle}</span>}
      {/* 行头写清这三条线是谁的，并给切换：足迹图那一行有 BTC/ETH，这一行也该有
          （用户 2026-12-07：「这里没有 ETH 吗？」）。抽屉里资产由页头统一切换，这里不重复一颗。 */}
      {compact ? null : <Segmented
        items={[
          { value: 'btc', labelKey: 'pages.intelligence.portal.dashboard.positioning.assets.btc' },
          { value: 'eth', labelKey: 'pages.intelligence.portal.dashboard.positioning.assets.eth' }
        ]}
        value={asset}
        onChange={(value) => onAssetChange(value === 'eth' ? 'eth' : 'btc')}
        ariaLabelKey="pages.intelligence.portal.dashboard.positioning.ratioAssetGroup"
        resolveText={resolveText} />}
      <span className="mi-positioning-ratio__window">{text.ratioWindow}</span>
      {/* 「怎么看」与足迹图同一套规格：文案与样式早就有，缺的是这一行渲染
          （界面设计 2026-12-07：死键 + 死 CSS）。 */}
      {compact ? null : <span className="mi-positioning-ratio__howto" data-ratio-howto="">{text.ratioHowTo}</span>}
      <ul className="mi-positioning-ratio__legend">
        {RATIO_SERIES_STYLE.map((style) => (
          <li key={style.id} data-series={style.id}>
            <i data-dash={style.dashStyle} style={{ background: style.colorVar }} aria-hidden="true" />
            {text.ratioSeries[style.id]}
          </li>
        ))}
      </ul>
    </div>
    <div className="mi-positioning-ratio__plot" ref={ref}
      onPointerMove={(event) => pickNearest(event.clientX)}
      onPointerLeave={() => setActiveIndex(undefined)}>
      {plot === undefined ? null : <svg width={box.width} height={box.height} role="img" aria-label={text.ratioChartAria}
        tabIndex={0} data-ratio-plot=""
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault()
            if (samples.length === 0) return
            const step = event.key === 'ArrowRight' ? 1 : -1
            const next = activeIndex === undefined ? (step > 0 ? 0 : samples.length - 1) : activeIndex + step
            setActiveIndex(Math.min(samples.length - 1, Math.max(0, next)))
          }
          if (event.key === 'Escape') setActiveIndex(undefined)
        }}>
        <line className="mi-positioning-ratio__balance" x1={box.padding.left} x2={box.width - box.padding.right}
          y1={plot.balanceY} y2={plot.balanceY} />
        {/* 十字线与三个点：只有浮层不算数——读者要知道读的是哪一个 x，键盘移动时更得看得见。 */}
        {active === undefined ? null : (
          <g className="mi-positioning-ratio__cursor" data-ratio-cursor={active.at}>
            <line x1={active.x} x2={active.x} y1={box.padding.top} y2={box.height - box.padding.bottom} />
            {RATIO_SERIES_STYLE.map((style) => {
              const y = active.y[style.id]
              return y === undefined ? null : (
                <circle key={style.id} cx={active.x} cy={y} r={2.5} fill={style.colorVar}
                  data-cursor-series={style.id} data-cursor-y={y} />
              )
            })}
          </g>
        )}
        {/* 越界尖点：不撑轴，但必须在图上看得见（ETH 大户账户比 6.69 被顶边切掉像渲染坏了）。 */}
        {plot.outliers.map((outlier) => (
          <g key={`outlier-${outlier.series}-${outlier.observedAt}`} data-ratio-outlier={outlier.series}>
            <circle cx={outlier.x} cy={outlier.y} r={2} className="mi-positioning-ratio__outlier" />
            <title>{text.ratioOutlierRange
              .replace('{series}', text.ratioSeries[outlier.series])
              .replace('{ratio}', outlier.ratio.toFixed(2))}</title>
          </g>
        ))}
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
      {/* 浮层放在这张图的容器里（`.mi-positioning-ratio__plot` 是 position: relative）——
          放在外面就会相对整卡定位，跑出这张图（2026-12-07 真机）。 */}
      {active === undefined ? null : (
        <div className="mi-positioning-ratio__readout" data-ratio-readout={active.at} ref={readoutRef}
          data-readout-left={placeReadout({ x: active.x, y: anchorY }).left}
          data-readout-top={placeReadout({ x: active.x, y: anchorY }).top}
          style={{
            left: `${placeReadout({ x: active.x, y: anchorY }).left}px`,
            top: `${placeReadout({ x: active.x, y: anchorY }).top}px`
          }}>
        <span className="mi-positioning-ratio__readout-at">{clock(active.at)}</span>
        <ul>
          {RATIO_SERIES_STYLE.map((style) => (
            <li key={style.id} data-readout-series={style.id}>
              <i data-dash={style.dashStyle} style={{ background: style.colorVar }} aria-hidden="true" />
              {text.ratioSeries[style.id]}
              <b>{active.values[style.id] === undefined ? text.missingValue : active.values[style.id]!.toFixed(4)}</b>
            </li>
          ))}
        </ul>
        </div>
      )}
    </div>
    <p className="mi-positioning-ratio__zone">{zoneLabel}</p>
  </div>
}
