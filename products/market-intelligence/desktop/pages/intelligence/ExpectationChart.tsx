import { useLayoutEffect, useMemo, useRef, useState } from 'react'

import { helpTrigger } from '@platform/ui/components/popover'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellCompactInstant, formatShellDay } from '@platform/ui/time/shellTimeFormat'

import { expectationBp, type PolicyPathDistribution, type PolicyPathOutcome } from '@capabilities/macro-research/browser'
import { pickReadoutWidth, placeReadout, READOUT_TIP_WIDTH } from './readoutPlacement'
import {
  B, computeExpectationGeometry, EXPECTATION_NARROW_PX, L, RM, T0
} from './expectationChartGeometry'

/* 这些仍从本文件对外导出：用例与调用方一直从这里拿，搬家不改契约。 */
export {
  binExpectationPoints, estimateEventLabelWidth, EXPECTATION_BIN_PX, EXPECTATION_PLOT_INSET, fitEventLabel
} from './expectationChartGeometry'

/**
 * 「利率数学期望」曲线。
 *
 * **绘制本身是从 `2026-11-13-K11-b.html` 搬过来的**：坐标函数、两条 `userSpaceOnUse` 渐变
 * （0 轴 0.02 → 曲线 0.40，红 `#B3362B` / 蓝 `#2E5F9E`）、零轴、红面积、2px 柠绿曲线、
 * 事件虚线 + 圆点 + 贴顶标注、纵轴刻度与 0 轴线。
 *
 * 三处改写（与原型不同，且必须不同）：
 * 1. 横轴是**绝对时刻**：原型把点按下标等距铺开，真实观测的间隔并不等距（有 10 分钟一段，
 *    也有 9 小时的空档），按下标铺会把空档压没、把密集段拉长。这里按时刻线性铺开。
 * 2. **按像素分箱**（见 `binExpectationPoints`）：1662 个点全画是噪点墙，而分箱必须按图宽做。
 * 3. 事件标注按时刻落位，标签宽度用估算（SVG 里量字要等布局，这里不需要精确到像素）。
 *
 * 读数面板（`mk-tip`）跟着鼠标走，键盘用左右键移点。它是**图自己的绝对定位子元素**，
 * 不开 portal、不是全局浮层，也不改变页面布局：每次移动只改面板里的 text 和它的 transform。
 */
/** 刻度：正数带 `+`，负数带 `−`（U+2212，不是连字符），零不带符号。 */
export function formatTick(value: number): string {
  const rounded = Math.round(value)
  if (rounded === 0) return '0bp'
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded)}bp`
}

/** 曲线上的一个点：绝对时刻、那一刻的加权期望（bp）以及算出它的五桶概率。 */
export type ExpectationPoint = Readonly<{ at: string; bp: number; values: PolicyPathDistribution }>

/** 一个事件标注：时刻、事件名（已本地化）、推动量（bp）、标注处曲线的高度（bp）。 */
export type ExpectationEvent = Readonly<{ at: string; label: string; changeBp: number; bp: number }>

const PANEL_ORDER: readonly PolicyPathOutcome[] = ['hike-25', 'hike-50-plus', 'no-change', 'cut-25', 'cut-50-plus']

/** 图例里名字与日期之间的分隔：只有这一处，别在拼接处各写一个。 */
const LEGEND_SEPARATOR = ' · '

/** 会议日的 `MM-DD`：日期本身就是日历日，不按时刻换时区（换时区会让 12-09 变成 12-08）。 */
function shortMeetingDate(value: string): string {
  return value.length >= 10 ? value.slice(5, 10) : value
}

export type ExpectationChartText = Readonly<{
  aria: string
  /** 五档的短名，与政策卡同一套词（`policyText.shortOutcomes`）。 */
  outcomes: Readonly<Record<PolicyPathOutcome, string>>
  expectation: string
  vsYesterday: string
  flat: string
  noHistory: string
  /** 图例只放名字+日期，解释进图注（界面设计 2026-12-10 签字）。 */
  legendCurrent: string
  legendFollowing: string
  /** 宽档 ⓘ 的第一句：实线＝本场、虚线＝下一场。 */
  seriesNote: string
  /** 窄档只说画着了的那条：窄档不画本场线，写成两句就是错的。 */
  seriesNoteNarrow: string
  /**
   * ⓘ 的第二句：两场之间没有点就是断开留空，不是缺数据。
   *
   * 可选：调用方给全（生产走 `expectationChartText`）；只缺这两句时图照样画，只是没有那颗 ⓘ，
   * 不许为了它把图整个炸掉。
   */
  seriesGapNote?: string
  /** 窄档的同一句（不提「两场」）。 */
  seriesGapNoteNarrow?: string
  /** <3 点时只显示当前值 + 这一句，不画线。 */
  justOpened: string
  /** 源是通的、但这一场盘口刚开市：替代「无历史可比」。 */
  notComparable: string
}>

type Selection = Readonly<{ index: number; pointer?: Readonly<{ x: number; y: number }>; keyboard: boolean }>

export function ExpectationChart({ points, following, meetingDates, events, height, width, text, latest }: Readonly<{
  points: readonly ExpectationPoint[]
  /**
   * 下一场会议自己的序列（用户 2026-12-10）：与 `points` 同一时间轴、同一 Y 轴，
   * 用同色虚线 + 空心点区分，**不许加第二种色相**（线型与点样式已经是两条通道）。
   */
  following?: Readonly<{ meetingDate: string; points: readonly ExpectationPoint[] }>
  /** 会议日（本场与下一场）：各画一条 1px 竖向虚线，落在轴内的才画。 */
  meetingDates?: readonly string[]
  events: readonly ExpectationEvent[]
  height: number
  width: number
  /** 图与读数面板的全部文案都由调用方给：图表组件里不写死任何一句可见文案。 */
  text: ExpectationChartText
  /**
   * 最后一点的「较上一日」。只有 hover/选中最后一点时才用得上。
   *
   * 传对象是为了把两件事分开：`undefined` = 不是最后一点（不显示这一行）；
   * `{}` = 是最后一点但没有 24 小时基准（显示「无历史可比」，不是 +0.0bp）。
   */
  latest?: Readonly<{ changeBp?: number }>
}>): React.ReactElement {
  const timeZone = useShellTimeZone()
  const stageRef = useRef<HTMLDivElement | null>(null)
  const tipRef = useRef<HTMLDivElement | null>(null)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 })
  const [tipHeight, setTipHeight] = useState(0)

  /**
   * 图例 / 窄档小字是 **SVG 外面的一行 HTML**（界面设计 2026-12-10）：画在 SVG 里就占绘图区坐标，
   * 会议日标签落在任意 x 都可能和图例撞（y 只差 2px）。说明句不进正文，收进行末端那颗 ⓘ
   * （用户 2026-11-10：说明性文字一律进 ⓘ），所以下面不再有第二行。
   *
   * 行高按那颗 ⓘ 算：`IconButton sm` 是 22（尺寸是闭集），再留 6 与图分开。
   */
  const TOPLINE_ROW_PX = 22 + 6
  const narrow = Math.floor(width) < EXPECTATION_NARROW_PX
  const hasFollowing = (following?.points.length ?? 0) > 0
  const currentMeetingDate = meetingDates?.[0]
  const followingMeetingDate = following?.meetingDate ?? meetingDates?.[1]
  const showTopline = narrow
    ? hasFollowing
    : currentMeetingDate !== undefined || followingMeetingDate !== undefined
  const chartHeight = Math.max(1, height - (showTopline ? TOPLINE_ROW_PX : 0))
  const geometry = useMemo(
    () => computeExpectationGeometry({ points, following, meetingDates, events, height: chartHeight, width, timeZone }),
    [points, following, meetingDates, events, chartHeight, width, timeZone]
  )

  // 只有「箱内有值」的位置可以被选中：命中按横向最近，不要求压在 2px 的线上。
  const selectable = useMemo(
    () => geometry.bins.flatMap((value, index) => value === null ? [] : [{ index, x: geometry.binX(index), y: geometry.Y(value) }]),
    [geometry]
  )

  // 舞台的盒子必须**量**出来，渲染期不许读 ref、也不许退回 prop 尺寸：
  // 夹边用的盒子一旦不是面板真正的容器，面板就会顺着越出 `.mk-plot` 压到下面的卡片上。
  useLayoutEffect(() => {
    const host = stageRef.current
    if (!host) return
    const measure = () => {
      const width = Math.floor(host.clientWidth)
      const height = Math.floor(host.clientHeight)
      setStageSize((previous) => previous.width === width && previous.height === height ? previous : { width, height })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    return () => observer.disconnect()
  }, [])

  // 量不到舞台或量不到面板高度时**不显示面板**：拿假尺寸硬算，就是把「没量到」变成「画错地方」。
  const measured = stageSize.width > 0 && stageSize.height > 0 && tipHeight > 0
  const panelVisible = selection !== null && measured
  // 宽度由 `pickReadoutWidth` 决定（降级时会换行），所以只量高度：它决定上下往哪边翻。
  const tipWidth = measured
    ? pickReadoutWidth({
      stageWidth: stageSize.width,
      ...(selection?.pointer ? { pointerX: selection.pointer.x } : {})
    })
    : READOUT_TIP_WIDTH
  useLayoutEffect(() => {
    const element = tipRef.current
    if (!element) return
    const next = element.offsetHeight
    if (next > 0 && next !== tipHeight) setTipHeight(next)
  }, [selection?.index, tipWidth, tipHeight])

  if (!points.length) return <div className="mk-plot__stage" />
  const followingLast = following?.points[following.points.length - 1]
  /**
   * 宽档图例的两项：名字来自文案键，日期取当次快照里那两场会议的实际日期。
   * 窄档不画横排图例（只留图上一行小字）：本就没有本场线，列两场反而误导。
   */
  const helpLines = (narrow ? [text.seriesGapNoteNarrow] : [text.seriesNote, text.seriesGapNote])
    .filter((line): line is string => line !== undefined)
  const legendItems = narrow ? [] : [
    ...(meetingDates?.[0] === undefined
      ? []
      : [{ key: 'current', label: `${text.legendCurrent}${LEGEND_SEPARATOR}${shortMeetingDate(meetingDates[0])}` }]),
    ...(followingMeetingDate === undefined
      ? []
      : [{ key: 'following', label: `${text.legendFollowing}${LEGEND_SEPARATOR}${shortMeetingDate(followingMeetingDate)}` }])
  ]

  const selected = selection ? selectable.find((item) => item.index === selection.index) : undefined
  const panelPoint = selection ? points[geometry.binObservation[selection.index]!] : undefined
  const isLast = selection !== null && geometry.binObservation[selection.index] === points.length - 1

  const placeTip = (): Readonly<{ left: number; top: number }> => {
    if (!selection || !measured) return { left: 0, top: 0 }
    const point = selected ?? selectable[0]!
    const rect = placeReadout({
      // 用舞台**真实**的盒子，而不是 SVG 的逻辑高度：两者在首帧或动画中可能差几个像素，
      // 差出来的那几像素正好会让面板底部越过绘图区，被上层或裁切吃掉。
      stage: { width: stageSize.width, height: stageSize.height },
      tip: { width: tipWidth, height: tipHeight },
      // SVG 上方那行 HTML 占掉了舞台顶部，点的 y 要换算到舞台坐标。
      point: { x: point.x, y: point.y + (showTopline ? TOPLINE_ROW_PX : 0) },
      ...(selection.pointer ? { pointer: selection.pointer } : {})
    })
    return { left: rect.left, top: rect.top }
  }

  const nearestByX = (x: number): number => {
    let best = selectable[0]!
    for (const item of selectable) if (Math.abs(item.x - x) < Math.abs(best.x - x)) best = item
    return best.index
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const host = stageRef.current
    if (!host || !selectable.length) return
    const rect = host.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    const index = nearestByX(x)
    // 同一个箱、位移不到 1px 就保持原 state：鼠标在箱内滑动不会触发重绘。
    setSelection((previous) => previous && previous.index === index && previous.pointer
      && Math.abs(previous.pointer.x - x) < 1 && Math.abs(previous.pointer.y - y) < 1
      ? previous
      : { index, pointer: { x, y }, keyboard: false })
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      setSelection(null)
      return
    }
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    if (!selectable.length) return
    event.preventDefault()
    const current = selection && selection.keyboard ? selectable.findIndex((item) => item.index === selection.index) : -1
    const next = current < 0
      ? (event.key === 'ArrowRight' ? 0 : selectable.length - 1)
      : clamp(current + (event.key === 'ArrowRight' ? 1 : -1), 0, selectable.length - 1)
    setSelection({ index: selectable[next]!.index, keyboard: true })
  }

  const tip = placeTip()

  return <div
    className="mk-plot__stage"
    ref={stageRef}
    tabIndex={0}
    role="group"
    aria-label={text.aria}
    onPointerMove={onPointerMove}
    onPointerLeave={() => setSelection(null)}
    onKeyDown={onKeyDown}
  >
      {/* 「这张图是什么」整层在 SVG 外面：图例（宽档）或小字（窄档）。SVG 里只留数据标签。
          说明句（哪条线是哪一场、留空不插值）不铺正文，收在行末那颗 ⓘ 里。 */}
      {showTopline
        ? <div className="mk-plot__topline">
          {narrow
            ? <span className="mk-plot__series-note">{text.seriesNoteNarrow}</span>
            : legendItems.map((item) => <span key={item.key} className="mk-plot__legend-item">{item.label}</span>)}
          <span className="mk-plot__topline-action">
            {/* 平台统一入口：读屏名是平台那句「查看说明」，浮层里放已经解析好的句子。 */}
            {helpLines.length === 0 ? null : helpTrigger({ lines: helpLines })}
          </span>
        </div>
        : null}
      <svg className="mk-plot__svg" width={geometry.W} height={geometry.H}
        viewBox={`0 0 ${geometry.W} ${geometry.H}`} aria-hidden="true">
        <defs>
          <linearGradient id="mk-g-red" gradientUnits="userSpaceOnUse" x1={0} y1={geometry.Y(0)} x2={0} y2={geometry.Y(geometry.HI)}>
            <stop offset="0" stopColor="#B3362B" stopOpacity="0.02" />
            <stop offset="1" stopColor="#B3362B" stopOpacity="0.40" />
          </linearGradient>
          <linearGradient id="mk-g-blue" gradientUnits="userSpaceOnUse" x1={0} y1={geometry.Y(0)} x2={0} y2={geometry.Y(geometry.LO)}>
            <stop offset="0" stopColor="#2E5F9E" stopOpacity="0.02" />
            <stop offset="1" stopColor="#2E5F9E" stopOpacity="0.40" />
          </linearGradient>
        </defs>
        {geometry.positiveOnly || !geometry.currentDrawn ? null
          : <rect x={L} y={geometry.Y(0)} width={geometry.plotW} height={geometry.Y(geometry.LO) - geometry.Y(0)} fill="url(#mk-g-blue)" />}
        {geometry.currentDrawn
          ? geometry.segments.map((segment) => <path key={`area-${segment[0]}`} d={geometry.areaPathOf(segment)} fill="url(#mk-g-red)" />)
          : null}
        {/* 本场＝实线 + 实心点；下一场＝同色虚线 + 空心点。只用线型与点样式区分，不加第二种色相。 */}
        {geometry.currentDrawn
          ? geometry.segments.map((segment) => <path key={`line-${segment[0]}`} className="mk-plot__line" d={geometry.lineOf(segment)}
            fill="none" stroke="var(--accent)" strokeWidth={1.6} strokeLinejoin="round" />)
          : null}
        {geometry.currentDrawn
          ? geometry.currentDots.map((dot, index) => <circle key={`dot-${index}`} className="mk-plot__dot"
            cx={dot.x} cy={dot.y} r={2.4} fill="var(--accent)" />)
          : null}
        {geometry.followingDrawn
          ? geometry.followingSegments.map((segment) => <path key={`following-${segment[0]}`} className="mk-plot__line-following"
            d={geometry.lineOfFollowing(segment)} fill="none" stroke="var(--accent)" strokeWidth={1.5}
            strokeDasharray="4 4" strokeLinejoin="round" opacity={0.75} />)
          : null}
        {geometry.followingDrawn
          ? geometry.followingDots.map((dot, index) => <circle key={`following-dot-${index}`} className="mk-plot__dot-following"
            cx={dot.x} cy={dot.y} r={2.4} fill="none" stroke="var(--accent)" strokeWidth={1.5} opacity={0.75} />)
          : null}
        {geometry.ticks.map((value) => {
          const isZero = Math.abs(value) < 1e-9
          return <g key={value}>
            <line x1={L} y1={geometry.Y(value)} x2={geometry.W - RM} y2={geometry.Y(value)}
              stroke="var(--text-strong)" strokeWidth={1} opacity={isZero ? 0.4 : 0.08} />
            <text x={L - 8} y={geometry.Y(value) + 3} fontSize={9} fill={isZero ? 'var(--text)' : 'var(--muted)'} textAnchor="end">
              {formatTick(value)}
            </text>
          </g>
        })}
        {geometry.meetingMarks.map((mark) => <g key={`meeting-${mark.date}`}>
          <line className="mk-plot__meeting-day" x1={mark.x} y1={T0} x2={mark.x} y2={geometry.H - B}
            stroke="var(--border)" strokeWidth={1} strokeDasharray="2 4" opacity={0.55} />
          {/* 标签在竖线顶端：底行整行留给日期轴，两者不会再抢同一 baseline。 */}
          <text className="mk-plot__meeting-label" x={mark.x} y={T0 - 4} fontSize={9} fill="var(--muted)"
            textAnchor="middle">
            {mark.date.slice(5)}
          </text>
        </g>)}
        {/* <3 点不画线，只留当前值 + 一句「盘口刚开」：两点一根直线会被读成趋势。 */}
        {geometry.hasFollowing && !geometry.followingDrawn && followingLast !== undefined
          ? <text className="mk-plot__just-opened" x={geometry.xOfMs(Date.parse(followingLast.at))} y={geometry.Y(followingLast.bp) - 6}
            fontSize={9} fill="var(--muted)" textAnchor="end">{text.justOpened}</text>
          : null}
        {events.map((event) => {
          const x = geometry.xOfMs(Date.parse(event.at))
          return <g key={`mark-${event.at}`}>
            <line x1={x} y1={T0} x2={x} y2={geometry.H - B} stroke="rgba(255,255,255,0.28)" strokeWidth={1} strokeDasharray="3 3" />
            <circle cx={x} cy={geometry.Y(event.bp)} r={3} fill="var(--accent)" />
          </g>
        })}
        {geometry.labels.map((label) => <text key={label.label} x={label.x.toFixed(1)} y={T0 + 10} fontSize={9.5}
          textAnchor="start" fill="var(--accent)">{label.label}</text>)}
        {geometry.dates.map((date) => <text className="mk-plot__axis-date" key={date.at} x={date.x.toFixed(1)} y={geometry.H - B + 16} fontSize={9}
          fill="var(--muted)" textAnchor={date.anchor}>{date.label}</text>)}
        {selected ? <g className="mk-plot__cross">
          <line x1={selected.x} y1={T0} x2={selected.x} y2={geometry.H - B} stroke="var(--accent)" strokeWidth={1} opacity={0.45} />
          <circle cx={selected.x} cy={selected.y} r={3.5} fill="var(--accent)" />
        </g> : null}
      </svg>

    <div
      className="mk-tip"
      ref={tipRef}
      data-active={panelVisible ? 'true' : 'false'}
      style={{
        ...(measured ? { width: `${tipWidth}px` } : {}),
        transform: `translate(${tip.left.toFixed(1)}px, ${tip.top.toFixed(1)}px)`
      }}
      aria-live={selection?.keyboard ? 'polite' : 'off'}
    >
      {panelPoint ? <PanelContent point={panelPoint} text={text} latest={isLast ? latest : undefined} timeZone={timeZone} /> : null}
    </div>
  </div>
}

/** 面板内容：时刻、五档概率各一行、加权期望；最后一个点再加「较上一日」。 */
function PanelContent({ point, text, latest, timeZone }: Readonly<{
  point: ExpectationPoint
  text: ExpectationChartText
  latest: Readonly<{ changeBp?: number }> | undefined
  timeZone: string
}>): React.ReactElement {
  const bp = expectationBp(point.values)
  return <>
    <span className="mk-tip__time">{formatShellCompactInstant(point.at, { timeZone })}</span>
    <dl className="mk-tip__mix">
      {PANEL_ORDER.map((outcome) => <div key={outcome}>
        <dt>{text.outcomes[outcome]}</dt>
        <dd>{(point.values[outcome] * 100).toFixed(1)}%</dd>
      </div>)}
    </dl>
    <div className="mk-tip__sum">
      <span>{text.expectation}</span>
      <b>{formatSignedBp(bp)}</b>
    </div>
    {latest === undefined ? null : <div className="mk-tip__delta">
      <span>{text.vsYesterday}</span>
      {latest.changeBp === undefined
        ? <b data-flat="true">{text.noHistory}</b>
        : <b data-flat={Math.abs(latest.changeBp) < 0.05 ? 'true' : 'false'}>
          {Math.abs(latest.changeBp) < 0.05 ? text.flat : formatSignedBp(latest.changeBp)}
        </b>}
    </div>}
  </>
}

/** 期望值带符号，一位小数：`+27.8bp` / `−1.4bp`（负号是 U+2212）。 */
function formatSignedBp(value: number): string {
  const magnitude = Math.abs(value)
  if (magnitude < 0.05) return '0.0bp'
  return `${value > 0 ? '+' : '−'}${magnitude.toFixed(1)}bp`
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high))
}

/**
 * Evenly spaced date labels, absolute times formatted in the reader's zone.
 *
 * `labelCount` follows the width (~one every 96px, at least two) so a narrow drawer does not stack
 * labels on top of each other, and a wider one is not left with three lonely dates.
 */
