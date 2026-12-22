import { useRef, type ReactElement } from 'react'

import { useDerivativesText } from '../../../i18n'
import type { DashboardFundingRateHistoryState } from '../../../model/dashboardFundingRateHistoryModel'
import type { DashboardPositioningViewState } from '../../../model/dashboardOpenInterestModel'
import { formatDashboardNotional } from '../../../model/dashboardOpenInterestModel'
import { sliceFundingWindow, type DogDetailWindow } from './dogDetailModel'
import { useDogDetail } from './DogDetailContext'
import { useDetailTimeFormats, useHostBox } from './DogDetailChartUtil'
import { DogDetailSlot, slotKindOf } from './DogDetailSlot'

const OI_FALLBACK = Object.freeze({ w: 360, h: 170 })
const FR_FALLBACK = Object.freeze({ w: 360, h: 110 })

const MONO = 'var(--zd-mono)'
const svgText = (size: string, fill: string, weight = 'var(--zd-fw-400)'): React.CSSProperties => ({
  fontFamily: MONO, fontSize: size, fontWeight: weight, fill
})

function seriesPath(points: readonly Readonly<{ t: number; v: number }>[], x: (t: number) => number, y: (v: number) => number): string {
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'}${x(point.t).toFixed(1)} ${y(point.v).toFixed(1)}`).join(' ')
}

/** 持仓名义额：BTC（金）与 ETH（紫）两条曲线，右端标当前值；窗口跟着 7天/24小时。 */
export function DogDetailOiChart({ positioning }: Readonly<{ positioning: DashboardPositioningViewState }>): React.JSX.Element {
  const { resolve } = useDerivativesText()
  const hostRef = useRef<HTMLDivElement | null>(null)
  const box = useHostBox(hostRef, OI_FALLBACK, true)
  const kind = slotKindOf(positioning.state)
  if (kind !== undefined) {
    return (
      <div className="chart" id="oiChart" ref={hostRef}>
        <div className="zd-slot-state">
          <DogDetailSlot kind={kind} {...(positioning.state === 'unavailable' || positioning.state === 'empty' ? { onRetry: positioning.onReload } : {})} />
        </div>
      </div>
    )
  }
  if (positioning.state !== 'available') return <div className="chart" id="oiChart" ref={hostRef} />
  const btc = positioning.btc.map((point) => ({ t: Date.parse(point.observedAt), v: point.notionalUsd }))
  const eth = positioning.eth.map((point) => ({ t: Date.parse(point.observedAt), v: point.notionalUsd }))
  if (btc.length === 0 && eth.length === 0) {
    return <div className="chart" id="oiChart" ref={hostRef}><div className="zd-slot-state"><DogDetailSlot kind="empty" /></div></div>
  }
  const allTimes = [...btc, ...eth].map((point) => point.t)
  const t0 = Math.min(...allTimes)
  const t1 = Math.max(...allTimes)
  const allValues = [...btc, ...eth].map((point) => point.v)
  let min = Math.min(...allValues)
  let max = Math.max(...allValues)
  if (max === min) { const pad = Math.max(1, Math.abs(max) * 0.01); min -= pad; max += pad }
  const { w: W, h: H } = box
  const left = 8
  const right = W - 48
  const top = 10
  const bottom = H - 16
  const x = (t: number): number => t1 === t0 ? (left + right) / 2 : left + ((t - t0) / (t1 - t0)) * (right - left)
  const y = (v: number): number => top + (1 - (v - min) / (max - min)) * (bottom - top)
  const gridYs = [0, 0.25, 0.5, 0.75, 1].map((fraction) => top + fraction * (bottom - top))
  const lastBtc = btc.at(-1)
  const lastEth = eth.at(-1)
  const labelX = right + 6
  let btcLabelY = lastBtc === undefined ? top : Math.max(top + 6, Math.min(bottom - 2, y(lastBtc.v)))
  let ethLabelY = lastEth === undefined ? top : Math.max(top + 6, Math.min(bottom - 2, y(lastEth.v)))
  if (lastBtc !== undefined && lastEth !== undefined && Math.abs(btcLabelY - ethLabelY) < 12) {
    if (btcLabelY <= ethLabelY) ethLabelY = Math.min(bottom - 2, btcLabelY + 12)
    else btcLabelY = Math.min(bottom - 2, ethLabelY + 12)
  }
  return (
    <div className="chart" id="oiChart" ref={hostRef}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={resolve('dogDetail.chartOiAria')}>
        {gridYs.map((gy, index) => (
          <line key={`g-${index}`} x1={left} y1={gy} x2={right} y2={gy} style={{ stroke: 'var(--zd-grid)' }} />
        ))}
        {eth.length > 0 ? <path d={seriesPath(eth, x, y)} fill="none" style={{ stroke: 'var(--zd-eth)', strokeWidth: 1.8, strokeLinejoin: 'round' }} /> : null}
        {btc.length > 0 ? <path d={seriesPath(btc, x, y)} fill="none" style={{ stroke: 'var(--zd-gold)', strokeWidth: 1.8, strokeLinejoin: 'round' }} /> : null}
        {lastBtc === undefined ? null : (
          <text x={labelX} y={btcLabelY} style={svgText('var(--zd-fs-11)', 'var(--zd-gold)', 'var(--zd-fw-700)')}>
            {formatDashboardNotional(lastBtc.v)}
          </text>
        )}
        {lastEth === undefined ? null : (
          <text x={labelX} y={ethLabelY} style={svgText('var(--zd-fs-11)', 'var(--zd-oi-eth)', 'var(--zd-fw-700)')}>
            {formatDashboardNotional(lastEth.v)}
          </text>
        )}
      </svg>
    </div>
  )
}

/** 资金费率 · 8h：BTC（金）与 ETH（紫）的结算点柱；窗口跟着 7天/24小时。 */
export function DogDetailFundingChart({ funding, window }: Readonly<{ funding: DashboardFundingRateHistoryState; window: DogDetailWindow }>): React.JSX.Element {
  const { resolve } = useDerivativesText()
  const { reloadFunding } = useDogDetail()
  const hostRef = useRef<HTMLDivElement | null>(null)
  const box = useHostBox(hostRef, FR_FALLBACK, true)
  const { short } = useDetailTimeFormats()
  const kind = funding.state === 'available' || funding.state === 'partial' ? undefined : slotKindOf(funding.state)
  if (kind !== undefined) {
    return (
      <div className="chart" id="frChart" ref={hostRef}>
        <div className="zd-slot-state">
          <DogDetailSlot kind={kind} onRetry={reloadFunding} />
        </div>
      </div>
    )
  }
  if (funding.state !== 'available' && funding.state !== 'partial') return <div className="chart" id="frChart" ref={hostRef} />
  const btcRaw = funding.btc === undefined ? [] : sliceFundingWindow(funding.btc, window)
  const ethRaw = funding.eth === undefined ? [] : sliceFundingWindow(funding.eth, window)
  if (btcRaw.length === 0 && ethRaw.length === 0) {
    return <div className="chart" id="frChart" ref={hostRef}><div className="zd-slot-state"><DogDetailSlot kind="empty" /></div></div>
  }
  const btc = btcRaw.map((point) => ({ t: Date.parse(point.observedAt), v: point.ratePercent }))
  const eth = ethRaw.map((point) => ({ t: Date.parse(point.observedAt), v: point.ratePercent }))
  const allTimes = [...btc, ...eth].map((point) => point.t)
  const t0 = Math.min(...allTimes)
  const t1 = Math.max(...allTimes)
  const values = [...btc, ...eth].map((point) => point.v)
  const min = Math.min(0, ...values)
  const max = Math.max(0, ...values)
  const isFallback = box.w === FR_FALLBACK.w && box.h === FR_FALLBACK.h
  const { w: W, h: H } = box
  const left = 8
  const right = W - 8
  const top = 8
  const base = isFallback ? 78 : Math.max(40, H - 26)
  const labelY = base + 20
  const x = (t: number): number => t1 === t0 ? (left + right) / 2 : left + ((t - t0) / (t1 - t0)) * (right - left)
  const y = (v: number): number => max === min ? base : top + ((max - v) / (max - min)) * (base - top)
  const zeroY = y(0)
  const distinctTimes = new Set(allTimes).size
  const bucketPx = distinctTimes <= 1 ? 20 : (right - left) / (distinctTimes - 1)
  const barW = Math.max(2, Math.min(12, bucketPx * 0.4))
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((fraction) => t0 + (t1 - t0) * fraction)
  const draw = (points: readonly Readonly<{ t: number; v: number }>[], dx: number, color: string, prefix: string): ReactElement[] =>
    points.map((point, index) => {
      const bx = x(point.t) + dx - barW / 2
      const by = y(point.v)
      const height = Math.max(1.5, Math.abs(by - zeroY))
      return <rect key={`${prefix}-${index}`} x={bx.toFixed(1)} y={Math.min(by, zeroY).toFixed(1)} width={barW.toFixed(1)} height={height.toFixed(1)} rx={1.5}
        style={{ fill: color, opacity: 0.9 }} />
    })
  return (
    <div className="chart" id="frChart" ref={hostRef}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={resolve('dogDetail.chartFundingAria')}>
        {draw(btc, -barW / 2, 'var(--zd-gold)', 'btc')}
        {draw(eth, barW / 2, 'var(--zd-vio)', 'eth')}
        <line x1={left} y1={base} x2={right} y2={base} style={{ stroke: 'var(--zd-baseline)' }} />
        {ticks.map((time, index) => (
          <text key={`t-${index}`} x={x(time)} y={labelY} textAnchor={index === 0 ? 'start' : index === ticks.length - 1 ? 'end' : 'middle'}
            style={svgText('var(--zd-fs-10)', 'var(--zd-muted)')}>
            {short(new Date(time).toISOString())}
          </text>
        ))}
      </svg>
    </div>
  )
}
