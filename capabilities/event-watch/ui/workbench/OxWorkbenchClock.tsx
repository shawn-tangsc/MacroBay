import { useLayoutEffect, useRef, type ReactElement } from 'react'
import { Maximize2 } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'

import rimUrl from '../clock/assets/clock-rim.webp'

import type { OxWorkbenchText } from '../../i18n/oxWorkbenchText'

const CX = 126
const CY = 124
const NAME_R = 108
const TIP_R = 80.5
const BASE_R = 72.5
const HALF_W = 4

function ringPoint(angleDeg: number, r: number): Readonly<{ x: number; y: number }> {
  const rad = angleDeg * Math.PI / 180
  return { x: CX + r * Math.sin(rad), y: CY - r * Math.cos(rad) }
}

function arrowPath(angleDeg: number): string {
  const tip = ringPoint(angleDeg, TIP_R)
  const base = ringPoint(angleDeg, BASE_R)
  const rad = angleDeg * Math.PI / 180
  const px = Math.cos(rad)
  const py = Math.sin(rad)
  const l = { x: base.x - px * HALF_W, y: base.y - py * HALF_W }
  const r = { x: base.x + px * HALF_W, y: base.y + py * HALF_W }
  return `M ${tip.x.toFixed(2)} ${tip.y.toFixed(2)} L ${l.x.toFixed(2)} ${l.y.toFixed(2)} L ${r.x.toFixed(2)} ${r.y.toFixed(2)} Z`
}

/** 核心指标钟表（按 event-watch/ui/clock 源码几何复刻；只做整体等比缩放）。 */
export function OxWorkbenchClock(props: Readonly<{ text: OxWorkbenchText['clock']; onOpen?: () => void }>): ReactElement {
  const { text, onOpen } = props
  const areaRef = useRef<HTMLDivElement | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const clockRef = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const area = areaRef.current
    const wrap = wrapRef.current
    const clock = clockRef.current
    if (area === null || wrap === null || clock === null) return undefined
    const fitClock = (): void => {
      const k = Math.min(1, area.clientWidth / 252, area.clientHeight / 248)
      if (!Number.isFinite(k) || k <= 0) return
      wrap.style.width = `${252 * k}px`
      wrap.style.height = `${248 * k}px`
      clock.style.transform = `scale(${k})`
    }
    fitClock()
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(fitClock)
      observer.observe(area)
      return () => { observer.disconnect() }
    }
    window.addEventListener('resize', fitClock)
    return () => { window.removeEventListener('resize', fitClock) }
  }, [])
  const pceAngle = 8
  const rateAngle = 180
  const cpiAngle = 90
  const payrollsAngle = 270
  const pcePos = ringPoint(pceAngle, NAME_R)
  const ratePos = ringPoint(rateAngle, NAME_R)
  const cpiPos = ringPoint(cpiAngle, NAME_R)
  const payrollsPos = ringPoint(payrollsAngle, NAME_R)
  const ticks = []
  for (let a = 0; a < 360; a += 15) {
    if (a === 240) continue
    const from = ringPoint(a, 76)
    const to = ringPoint(a, 80.5)
    ticks.push(<line key={a} className="mi-clock__tick" x1={from.x.toFixed(2)} y1={from.y.toFixed(2)} x2={to.x.toFixed(2)} y2={to.y.toFixed(2)} />)
  }
  return (
    <section className="panel clock-panel" id="clockPanel">
      <div className="panel-h">
        <h2>{text.title}</h2>
        {onOpen === undefined ? null : (
          <IconButton
            ariaLabelKey="oxWorkbench.clock.open"
            icon={Maximize2}
            onSelect={() => onOpen()}
            resolveText={(key) => key === 'oxWorkbench.clock.open' ? text.open : key}
            size="sm"
            variant="plain"
          />
        )}
      </div>
      <div className="clock-area" id="clockArea" ref={areaRef}>
        <div className="clock-scale" id="clockScale" ref={wrapRef}>
          <div
            ref={clockRef}
            className="mi-clock" id="miClock"
            style={{
              '--mi-clock-center-x': '50%', '--mi-clock-center-y': '50%',
              '--mi-clock-flow-in': '81.3px', '--mi-clock-flow-out': '83.3px',
              '--mi-clock-flow-break-from': '210deg', '--mi-clock-flow-break-to': '240deg',
              '--mi-clock-glow-in': '80.5px', '--mi-clock-glow-out': '85px',
              '--mi-clock-glow-blur': '2.5px', '--mi-clock-glow-opacity': '0.35',
              '--mi-clock-flow-gradient': 'linear-gradient(180deg, transparent 0%, color-mix(in srgb, var(--mi-clock-flow) 6%, transparent) 40%, color-mix(in srgb, var(--mi-clock-flow) 18%, transparent) 70%, color-mix(in srgb, var(--mi-clock-flow) 45%, transparent) 88%, color-mix(in srgb, var(--mi-clock-flow) 80%, transparent) 96%, color-mix(in srgb, var(--mi-clock-flow) 78%, white) 100%)'
            } as React.CSSProperties}
          >
            <img className="mi-clock__rim" src={rimUrl} alt="" />
            <div className="mi-clock__flow"><div className="mi-clock__orbit" /></div>
            <div className="mi-clock__flow is-glow"><div className="mi-clock__orbit is-glow" /></div>
            <svg className="mi-clock__svg" viewBox="0 0 252 248" aria-hidden="true">
              {ticks}
              <path className="mi-clock__arrow is-pce" d={arrowPath(pceAngle)} />
              <path className="mi-clock__arrow is-rate" d={arrowPath(rateAngle)} />
              <path className="mi-clock__arrow is-cpi" d={arrowPath(cpiAngle)} />
              <path className="mi-clock__arrow is-payrolls" d={arrowPath(payrollsAngle)} />
            </svg>
            <div className="mi-clock__core">
              <span className="mi-clock__row1">
                <span className="mi-clock__name">{text.name}</span>
                <span className="mi-clock__badge">{text.badge}</span>
              </span>
              <span className="mi-clock__label">{text.label}</span>
              <p className="mi-clock__value">{text.value}</p>
              <span className="mi-clock__facts">{text.factsConsensus} <b>{text.consensus}</b> · {text.factsPrevious} <b>{text.previous}</b></span>
            </div>
            <div className="mi-clock__category" data-category="pce" style={{ left: pcePos.x + 'px', top: pcePos.y + 'px' }}>
              <span className="mi-clock__category-name">{text.catPce}</span>
            </div>
            <div className="mi-clock__category" data-category="rate" style={{ left: ratePos.x + 'px', top: ratePos.y + 'px' }}>
              <span className="mi-clock__category-name">{text.catRate}</span>
            </div>
            <div className="mi-clock__category" data-category="cpi" style={{ left: cpiPos.x + 'px', top: cpiPos.y + 'px' }}>
              <span className="mi-clock__category-name">{text.cpi}</span>
            </div>
            <div className="mi-clock__category" data-category="payrolls" style={{ left: payrollsPos.x + 'px', top: payrollsPos.y + 'px' }}>
              <span className="mi-clock__category-name">{text.payrolls}</span>
            </div>
          </div>
        </div>
      </div>
      <div className="clock-more">
        <span className="cm-txt">{text.more}</span>
        <span className="cm-chips"><button type="button">{text.cpi}</button><button type="button">{text.payrolls}</button></span>
      </div>
    </section>
  )
}
