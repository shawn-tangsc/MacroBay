import type { CockpitCardView } from './cockpitCardData'
import type { CockpitDrawerText } from './cockpitText'
import {
  cockpitDialGeometry, DIAL_HALF_SPAN_DEG, DIAL_HUB_PX, DIAL_NEEDLE_PX
} from './cockpitDialGeometry'

/**
 * 抽屉第 ① 段：三只表放大（2026-12-09）。
 *
 * **读数与卡面同源**：这里只吃 `cockpitCardView` 的结果（卡面也是那一个函数算出来的），
 * 本文件不取序列、不判 available、不自己乘除——两处各算一套，就会出现「卡上 +0.45%、抽屉里 +0.44%」。
 *
 * 形状沿用原型那三只表，只是放大到抽屉宽度：中间 Ø150 的弧、两侧各一条横向刻度条。
 * 颜色全部走卡内既有 token，不新造色值；缺数据的一只写「未接」，不画空弧、不补 0。
 */
// 形状从 `cockpitDialGeometry` 取（那三个数是从卡面美术层量出来的）；这里只剩抽屉自己的尺寸。
const CENTER_RADIUS = cockpitDialGeometry.radiusPx
const ARC_SPAN_DEG = cockpitDialGeometry.arcSpanDeg
const STRIP_WIDTH = 260
const STRIP_HEIGHT = 10

const cx = 90
const cy = 90

/** 270° 弧的路径：从下方缺口两侧各留 45°（与原型中表同一个读法：0 在正下方）。 */
function arcPath(radius: number): string {
  const start = polar(radius, -ARC_SPAN_DEG / 2 + 90)
  const end = polar(radius, ARC_SPAN_DEG / 2 + 90)
  return `M ${start.x} ${start.y} A ${radius} ${radius} 0 1 1 ${end.x} ${end.y}`
}

function polar(radius: number, degrees: number): Readonly<{ x: number; y: number }> {
  const radians = (degrees * Math.PI) / 180
  return { x: cx + radius * Math.cos(radians), y: cy + radius * Math.sin(radians) }
}

/** 百分比读数：与卡面同一个 `toFixed(2)` 口径，正负都带符号。 */
function pct(value: number | undefined): string {
  if (value === undefined) return ''
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}%`
}

function money(value: number | undefined): string {
  if (value === undefined) return ''
  return `$${(value / 1e9).toFixed(2)}B`
}

export function CockpitDrawerDials({ view, text }: Readonly<{
  view: CockpitCardView
  text: CockpitDrawerText
}>): React.JSX.Element {
  return (
    <div className="mi-cockpit-drawer__dials">
      <Dial label={text.dialFlow} caption={view.left.change24hPct === undefined ? text.notConnected : pct(view.left.change24hPct)}
        angleDeg={view.left.angleDeg} />
      <Dial label={text.dialRisk}
        caption={view.center.hasLiquidation
          ? `${pct(view.center.downPct === undefined ? undefined : -view.center.downPct)} / ${pct(view.center.upPct)}`
          : text.notConnected}
        angleDeg={view.center.downAngle} />
      <Dial label={text.dialRemaining} caption={view.right.notionalUsd === undefined ? text.notConnected : money(view.right.notionalUsd)}
        angleDeg={view.right.angleDeg} />
    </div>
  )
}

/**
 * 一只表：中央 Ø150 弧 + 指针；下面一条横向刻度条，把量程两端写出来。
 *
 * 没有读数（`angleDeg` 为 null）时**连弧带针一起不画**——空弧会被读成「这一只表的量程是 0 到 0」，
 * 一根指到 0 的针等于给了一个数；这一只只留表名与「未接」。
 */
function Dial({ label, caption, angleDeg }: Readonly<{
  label: string
  caption: string
  angleDeg: number | null
}>): React.JSX.Element {
  const missing = angleDeg === null
  return (
    <figure className="mi-cockpit-drawer__dial">
      <svg width={180} height={180} role="img" aria-label={`${label} ${caption}`} viewBox="0 0 180 180">
        {missing ? null : (
          <>
            <path className="mi-cockpit-drawer__dial-arc" d={arcPath(CENTER_RADIUS)} />
            <g transform={`rotate(${Math.max(-DIAL_HALF_SPAN_DEG, Math.min(DIAL_HALF_SPAN_DEG, angleDeg))} ${cx} ${cy})`}>
              <line className="mi-cockpit-drawer__dial-needle" x1={cx} y1={cy} x2={cx} y2={cy - DIAL_NEEDLE_PX} />
              <circle className="mi-cockpit-drawer__dial-hub" cx={cx} cy={cy} r={DIAL_HUB_PX} />
            </g>
          </>
        )}
      </svg>
      <figcaption className="mi-cockpit-drawer__dial-caption">
        <span className="mi-cockpit-drawer__dial-label">{label}</span>
        <span className="mi-cockpit-drawer__dial-value" data-dial-value={label}>{caption}</span>
      </figcaption>
      {/* 横向刻度条：量程两端 + 中点，读数已经在上面写了，这里只交代刻度。 */}
      <div className="mi-cockpit-drawer__dial-strip" aria-hidden="true">
        <i />
        <i />
        <i />
      </div>
    </figure>
  )
}

/** 刻度条的尺寸常量导出给样式用例对账：CSS 里手抄一份就会漂。 */
export const cockpitDrawerDialMetrics = Object.freeze({ stripWidth: STRIP_WIDTH, stripHeight: STRIP_HEIGHT })
