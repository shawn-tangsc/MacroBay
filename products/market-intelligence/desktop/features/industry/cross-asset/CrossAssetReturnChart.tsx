import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useChartVisibilityPause } from './useChartVisibilityPause'
import { useNearViewport } from './useNearViewport'
import { OFFLINE_CHART_SIZE, measureChartHost } from './crossAssetChartSize'
import { Button } from 'antd'
import * as echarts from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { DataZoomComponent, GridComponent, MarkLineComponent, MarkPointComponent, TooltipComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import { crossAssetContractPolicy } from '../../../../contracts/crossAssetObservationContracts'
import type { CrossAssetId, CrossAssetMacroProxyId, CrossAssetSnapshot } from '../../../../contracts/crossAssetObservationContracts'
import type { CrossAssetEventLine } from './crossAssetEventLines'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { crossAssetChartOption, formatReturnPercent, CROSS_ASSET_CHART_GRID, CROSS_ASSET_MIN_ZOOM_SPAN } from './crossAssetReturnChartOptions'
import { placeEventLabels, eventLabelBandHeight, EVENT_LABEL_ROW_PX } from './crossAssetEventLabelLayout'
import { CrossAssetEventLabelBand } from './CrossAssetEventLabelBand'
import { readCrossAssetChartFonts, readCrossAssetChartPalette } from './crossAssetChartTheme'
import { crossingMarksOf, latestCrossingSentence as latestCrossingSentenceOf } from './crossAssetChartCrossings'
import { linePercentInWindow, type Zoom } from './crossAssetChartWindow'

/**
 * 图上能画的线。行 id 与线 id 在这五条上同名，是刻意的：一格关掉，那一行与那条线一起消失。
 *
 * **合成线的口径**：美元 / 黄金一行背后是主源 + 备用源两个格（`quotes:usd` + `quotes:usd-fallback`），
 * 只有两个格都关掉时这一行才进 `hideStatusRows`，也才把这条线交给 `hiddenLines`——主源关、
 * 备用源还开着时线照旧画，因为它读的仍是一份开着的格。
 */
/** 五条图线的闭集**只有契约一份**：service 的 `sharpMoveLegs` 与这里都从 `crossAssetContractPolicy.chartLines` 派生。 */
export const crossAssetChartLines = crossAssetContractPolicy.chartLines

export type CrossAssetChartLineId = (typeof crossAssetChartLines)[number]

/** 两段线各自的口径：币种三腿在主快照里，美元/黄金两条参照在宏观快照里。 */
const CRYPTO_LINES = ['index', 'btc', 'eth'] as const satisfies readonly CrossAssetId[]
const MACRO_LINES = ['dxy', 'gold'] as const satisfies readonly CrossAssetMacroProxyId[]

/**
 * 注册集合**钉死在这里**：这张图只用折线、网格、浮层、标线与缩放，加 SVG 渲染器，不整包引 ECharts。
 * 用例按这个数组逐个比对（多注册一个、少注册一个、换成 `import *` 都会红）。
 *
 * 为什么用 SVG 渲染器：这个 workspace 跑在 Electron 里，也要在 happy-dom 的用例里渲染，SVG 两种环境
 * 都不需要 canvas。
 */
export const CHART_MODULES = [LineChart, GridComponent, TooltipComponent, MarkLineComponent, MarkPointComponent, DataZoomComponent, SVGRenderer] as const

echarts.use([...CHART_MODULES])

/** 按「哪些行被关掉」给出去掉哪些线；行 id 与线 id 同名，映射只此一处。 */
export function chartLinesHiddenBy(hiddenRows: readonly string[]): readonly CrossAssetChartLineId[] {
  return crossAssetChartLines.filter((line) => hiddenRows.includes(line))
}

const isCryptoLine = (line: LineId): line is CrossAssetId => line === 'index' || line === 'btc' || line === 'eth'

/** A line's points on the window grid: the crypto legs from their own curves, the dollar and gold from the macro ones. */
function pointsOfLine(
  curves: CrossAssetSnapshot['curves'], macroCurves: CrossAssetSnapshot['macroCurves'], line: LineId
): readonly { at: string; returnPercent: number | null }[] {
  return isCryptoLine(line) ? curves[line as CrossAssetId] ?? [] : macroCurves?.[line as CrossAssetMacroProxyId] ?? []
}

/**
 * 本段没有可比数据的线：这条线一个点都没有值，也没有仍在形成的尾巴。
 *
 * 说的是**数据**，不是渲染——线画不出来是结果，读者要的是「这一段的数据怎么了」。**读失败不在这里**：
 * 整条通道没读到、或某一格没启用/读不到时，线根本不进图例（调用点的 `hiddenLines` 与状态分支各管各的）。
 * 美元/黄金两条线只在真有曲线时才进图例，所以空数组不算「本段无数据」——那是这一腿压根没有数据。
 *
 * 图例后面那句话与图标题 ⓘ 里的原因都从这里来：一个判据，两处转述。
 */
export function linesWithoutComparableData(input: Readonly<{
  curves: CrossAssetSnapshot['curves']
  macroCurves?: CrossAssetSnapshot['macroCurves']
  forming?: CrossAssetSnapshot['forming']
}>): readonly CrossAssetChartLineId[] {
  return crossAssetChartLines.filter(line => {
    const points = pointsOfLine(input.curves, input.macroCurves, line)
    if (points.length === 0) return isCryptoLine(line)
    if (points.some(point => point.returnPercent !== null)) return false
    // 仍在形成的那一段也是画得出来的点：没有收盘值不等于这条线什么都没有。
    return !isCryptoLine(line) || (input.forming?.[line]?.returnPercent ?? null) === null
  })
}

/**
 * 量不到容器尺寸时（离屏首帧、用例环境，`clientWidth` 为 0）先按这个尺寸画一份，布局一出现就换成真值。
 * 它**不是**图框高度：高度由 CSS 的地板与行高决定，这里只是给「量不出来」那一刻一个能画的画布。
 */
/**
 * 触控板两指横滑 → 视窗平移多少。**纯函数**，好用例钉方向与夹边。
 *
 * 口径与浏览器的滚动容器一致：`deltaX` 正数（自然滚动下两指往左）看到更晚的数据，`start` 变大；
 * 一次滑动的位移按「占绘图区宽度的比例 × 当前视窗宽度」折算，所以缩得越紧、同样一滑走得越少。
 * 视窗已经是整段（`span >= 100`）时没有可移的，原样返回——那时读者的手势应该是捏合放大。
 */
export function panWindowByWheel(zoom: Zoom, deltaX: number, width: number): Zoom {
  const span = zoom.end - zoom.start
  if (span >= 100 || width <= 0 || !Number.isFinite(deltaX)) return zoom
  const start = Math.min(Math.max(0, zoom.start + deltaX / width * span), 100 - span)
  return { start, end: start + span }
}

type LineId = CrossAssetId | CrossAssetMacroProxyId
type Text = {
  chart: string; assets: Record<CrossAssetId, string>; macroAssets: Record<CrossAssetMacroProxyId, string>
  noData: string; forming: string
  /** 图例里那条本段没有可比数据的线，名字后面说一句（原因在图标题的 ⓘ 里）。说的是数据，不是渲染。 */
  lineNoComparableData: string
  /** What a line's tooltip and its accessible name read: the time, then what happened. */
  eventLine: string; eventsCollapsed: string
  /** 同一条线上多个名字之间的分隔符（由文案给：写死顿号会让英文界面出现「A、B」）。 */
  eventLineSeparator: string
  /** 发布族 id → 族名：同一分钟同族多测度只出一个名字。 */
  eventFamily: Record<string, string>
  /** 相对强弱换人：图例末尾那一项、图下那句、以及「A 超过 B」的句式。 */
  crossingLegend: string; crossingLatest: string; crossingName: string
  /** 同一分钟里官方与 provider 都在、却没能确认是同一条发布时，线上要说明这件事（设计 145 §8 B）。 */
  eventLineIdentityUnconfirmed: string
}

/** 视窗：百分比（0–100）。ECharts 的 `dataZoom` 与「从哪一格画到哪一格」都用这套坐标。 */
const FULL_ZOOM: Zoom = { start: 0, end: 100 }

export function CrossAssetReturnChart({ curves, macroCurves, forming, events, eventsCollapsed, crossings, onSelectEvent, text, hiddenLines }: {
  curves: CrossAssetSnapshot['curves']; macroCurves?: CrossAssetSnapshot['macroCurves']
  /**
   * 读者在设置里关掉的格：这些线连同图例一起不画（不是画 0、不是灰掉）。
   * 与图内那颗「点图例隐藏」是两件事：那个是读者临时看图，这个是这一格根本不读。
   */
  hiddenLines?: readonly CrossAssetChartLineId[]
  forming?: CrossAssetSnapshot['forming']; text: Text
  /**
   * 这一窗的相对强弱换人（快照已经按「每对最近一次」收敛）。标记的 y 这里算：用**正在画的序列**在那一格
   * 的两个值取交点，任一条没有值就不画——绝不挪高度、不补点。
   */
  crossings?: CrossAssetSnapshot['relativeStrengthCrossings']
  /** The window's high-importance calendar events, already reduced to one line per minute. */
  events?: readonly CrossAssetEventLine[]
  /** How many lines the cap left out, so the reader is told the plot is not the whole calendar. */
  eventsCollapsed?: number
  onSelectEvent?: (line: CrossAssetEventLine) => void
}): React.ReactElement {
  const formatTime = useShellTimeFormat()
  const timeZone = useShellTimeZone()
  /**
   * 轴刻度用紧凑口径：同日 `HH:mm`、跨日 `MM-DD HH:mm`，不带时区——几个刻度各印一遍 `GMT+8` 会互相压字。
   *
   * **必须 `useCallback`**：它进 `labels` 的 memo，而 `labels` 是重建图表的依赖之一。每次渲染换个身份
   * 就等于每次渲染都 `dispose` 再 `init` 一遍 ECharts——拖动在第一帧就被掐断、横滑一格重建一次
   * （用户 2026-11-27 真机：「放大后左右滑动不能移动窗口」）。
   */
  const formatTick = useCallback(
    (instant: string): string => formatShellClock(instant, { timeZone }) ?? formatTime(instant),
    [formatTime, timeZone]
  )
  const [hidden, setHidden] = useState<readonly LineId[]>([])
  const [zoom, setZoom] = useState<Zoom>(FULL_ZOOM)
  /** 键盘读数停在第几格（ECharts 的浮层由指针驱动，键盘得自己记位置）。 */
  const [inspected, setInspected] = useState<number | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  /** 名字带的容器：每帧同步时要改它的高度与每一块的横坐标。 */
  const bandRef = useRef<HTMLDivElement | null>(null)
  /** 手势挂在**绘图区**这一层：`svg` 是 ECharts 的，事件照样冒泡到这里。 */
  const plotRef = useRef<HTMLDivElement | null>(null)
  /** 竖线那条轨道：`rendered` 里按库的当下视窗重摆每一条（见 `syncEventLines`）。 */
  const trackRef = useRef<HTMLDivElement | null>(null)
  /** 绘图区实宽：竖线名字挂左还是右要靠它算「左边还剩多少」。量不到时用离屏兜底宽。 */
  const [plotWidth, setPlotWidth] = useState(0)
  const chartRef = useRef<echarts.ECharts | null>(null)
  /** 缩放状态的最新值：ECharts 的 `datazoom` 回调闭包拿不到 React state 的新值。 */
  const zoomRef = useRef<Zoom>(FULL_ZOOM)

  /** Macro lines are drawn only when the wire carried them, and only when they have a curve at all. */
  const listed: readonly LineId[] = [...CRYPTO_LINES, ...MACRO_LINES.filter(proxy => (macroCurves?.[proxy]?.length ?? 0) > 0)]
    .filter(id => hiddenLines?.includes(id as CrossAssetChartLineId) !== true)
  const visible = listed.filter(id => !hidden.includes(id))
  const withoutComparableData = linesWithoutComparableData({
    curves, ...(macroCurves === undefined ? {} : { macroCurves }), ...(forming === undefined ? {} : { forming })
  })
  const labelOf = (id: LineId): string => id in curves ? text.assets[id as CrossAssetId] : text.macroAssets[id as CrossAssetMacroProxyId]

  /**
   * 横轴：收盘那几格的时刻 ∪ 未闭合那一刻。**同一个时刻只出现一次**，五条线（含虚线尾）逐格对齐，
   * 任何一条缺这一格就是断线。
   */
  const grid = useMemo(() => [...new Set([
    ...curves.index.map(point => Date.parse(point.at)),
    ...CRYPTO_LINES.flatMap(line => {
      const tail = forming?.[line]
      return tail ? [Date.parse(tail.at)] : []
    })
  ])].sort((left, right) => left - right), [curves.index, forming])

  const labels = useMemo(() => grid.map(at => formatTick(new Date(at).toISOString())), [grid, formatTick])

  const instants = useMemo(() => grid.map(at => formatTime(new Date(at).toISOString(), 'second')), [grid, formatTime])

  /** 换人里那两条腿的名字：与图例、与旁边的行同名（一格一个仪器名）。 */
  const crossingNameOf = useCallback((id: CrossAssetChartLineId): string =>
    id === 'dxy' || id === 'gold' ? text.macroAssets[id] : text.assets[id], [text])

  /**
   * 菱形跟着**看得见的腿**走：一对里任一腿被图例关掉，这枚就不画（`visible` 是同一份名单，
   * 所以「关掉 ETH，BTC↔ETH 那枚仍贴在 BTC 线上」不会发生）。
   */
  const crossingMarks = useMemo(() => crossingMarksOf({
    crossings, curves, macroCurves, visible, grid, labels
  }), [crossings, curves, macroCurves, grid, labels, visible.join('|')])

  const latestCrossingSentence = useMemo(() => latestCrossingSentenceOf({
    crossings,
    copy: { crossingLatest: text.crossingLatest, crossingName: text.crossingName },
    nameOf: crossingNameOf,
    clockOf: instant => formatTime(instant, 'minute')
  }), [crossings, text, crossingNameOf, formatTime])

  // 页签不可见、或还没滚到附近（提前 300px）都不干活；判据在 `echarts.init` 之前生效。
  const shouldDraw = !useChartVisibilityPause() && useNearViewport(plotRef)
  useEffect(() => {
    if (!shouldDraw) return undefined
    const element = hostRef.current
    if (element === null || visible.length === 0 || grid.length < 2) return undefined
    /**
     * 宽高**只从容器量**，不再用一个写死的数。上一版写死 200 高：图框地板是 150/116，库按 200 排版、
     * `svg` 又被 CSS 拉成 100% 高，等于把刻度压扁；宽度取 `|| 640` 则会在量到 0 时画出一份错的尺寸。
     * 容器当下没布局（宽高 0，离屏首帧与用例环境）就返回 `undefined`，由调用方兜底。
     */
    // **复用实例**（2026-12-09「切页面很卡」）：切页时 paused 翻回 false 会让本 effect 重跑，
    // 上一版因此每次都 init 一遍；实例只在卸载时销毁（下一个 effect）。
    const created = chartRef.current ?? echarts.init(element, undefined, { renderer: 'svg', ...(measureChartHost(element) ?? OFFLINE_CHART_SIZE) })
    chartRef.current = created
    // 名字挂哪一侧要按实宽算；同一个数不会引起重渲染，也不在画图依赖里（不会重建实例）。
    setPlotWidth(measureChartHost(element)?.width ?? OFFLINE_CHART_SIZE.width)
    const resizeToElement = (): void => {
      const size = measureChartHost(element)
      if (size === undefined) return
      created.resize(size)
      setPlotWidth(size.width)
    }
    const palette = readCrossAssetChartPalette(element)
    const fonts = readCrossAssetChartFonts(element)
    const series = visible.map(id => {
      const points = new Map(pointsOfLine(curves, macroCurves, id).map(point => [Date.parse(point.at), point.returnPercent]))
      const tail = isCryptoLine(id) ? forming?.[id as CrossAssetId] : undefined
      const tailAt = tail === undefined || tail === null ? undefined : Date.parse(tail.at)
      const values = grid.map(at => (tailAt !== undefined && at === tailAt ? tail!.returnPercent : points.get(at) ?? null))
      const formingIndex = tailAt === undefined ? undefined : grid.indexOf(tailAt)
      return {
        id,
        name: labelOf(id),
        color: palette.lines[id as keyof typeof palette.lines],
        values,
        ...(formingIndex === undefined || formingIndex < 1 ? {} : { formingIndex })
      }
    })
    created.setOption(crossAssetChartOption({
      labels, instants, series, zoom: zoomRef.current,
      theme: { palette, fonts }, copy: { noData: text.noData, forming: text.forming },
      crossings: crossingMarks
    }), true)
    /**
     * **每画完一帧就把竖线摆一次**（用户 2026-11-27：「socket 小范围动的时候，曲线跟着走了、事件竖线没跟着走」）。
     *
     * 竖线是 HTML 按钮，位置原先是 React 按 `datazoom` 回调给的状态摆的：那条路要等一次 setState + 一次
     * 渲染，落在库的渲染循环之外——库为了跟手会把它自己那一帧按 `animation` 追过去，两边的窗口于是差一帧，
     * 看起来就是曲线在动、线钉着。挂在 `zr` 的 `rendered` 上，读的是**库当下的视窗**，线于是跟曲线同一帧。
     */
    const syncEventLines = (): void => {
      const track = trackRef.current
      if (track === null) return
      const viewport = (created.getOption().dataZoom as unknown as Zoom[] | undefined)?.[0]
      if (viewport === undefined) return
      const first = grid[0]
      const last = grid[grid.length - 1]
      if (first === undefined || last === undefined) return
      const wide = Math.max(0, element.clientWidth - CROSS_ASSET_CHART_GRID.left - CROSS_ASSET_CHART_GRID.right)
      const layout = { leftInset: CROSS_ASSET_CHART_GRID.left, trackWidth: wide } as const
      // 一次算完所有线的百分比再统一排布：行是**互相**让出来的，逐条各算各的必然压在一起。
      const nodes = [...track.querySelectorAll<HTMLElement>('[data-event-marker]')]
      const entries = nodes.flatMap((node) => {
        const percent = linePercentInWindow({ atMs: Number(node.dataset.eventMarker), firstMs: first, lastMs: last, zoom: viewport })
        return percent === undefined ? [] : [{ node, percent, label: node.dataset.eventLabel ?? '' }]
      })
      const placements = placeEventLabels(entries.map(entry => ({ leftPercent: entry.percent, label: entry.label })), layout)
      const band = bandRef.current
      if (band !== null) band.style.height = `${eventLabelBandHeight(placements)}px`
      entries.forEach((entry, position) => {
        const placement = placements[position]
        if (placement === undefined) return
        entry.node.style.left = `${entry.percent}%`
        const chip = band?.querySelector<HTMLElement>(`[data-event-line="${entry.node.dataset.eventMarker ?? ''}"]`)
        if (chip === undefined || chip === null) return
        chip.style.left = `${placement.centerPx}px`
        chip.dataset.row = String(placement.row)
        chip.style.top = `${placement.row * EVENT_LABEL_ROW_PX}px`
      })
    }
    // 读者捏合 / 拖动时 ECharts 自己改视窗；这里把状态接回来（事件竖线、`data-zoom` 要跟着动）。
    created.on('datazoom', () => {
      const [current] = created.getOption().dataZoom as unknown as { start: number; end: number }[]
      if (current === undefined) return
      const next = { start: current.start, end: current.end }
      zoomRef.current = next
      setZoom(next)
      // 库改视窗就是在这一帧改的：线当场跟上，不等 React 那次渲染（用户 2026-11-27 报的差一帧）。
      syncEventLines()
    })
    /**
     * 容器尺寸变了（窗口缩放、抽屉推开、首次布局晚于这次 effect）就重量一次再画：ECharts 不会自己
     * 跟着 DOM 走。`ResizeObserver` 缺席时（用例环境）退回一次 `requestAnimationFrame`。
     */
    const zr = created.getZr()
    zr.on('rendered', syncEventLines)
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => { resizeToElement() })
    observer?.observe(element)
    const frame = observer !== undefined || typeof requestAnimationFrame === 'undefined'
      ? undefined
      : requestAnimationFrame(() => { resizeToElement() })
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      observer?.disconnect()
      zr.off('rendered', syncEventLines)
      // **不在这里 dispose**：实例跨数据更新、跨隐藏/显示复用，只有卸载才销毁（下一个 effect）。
    }
    // 五条线的数据、图例开关与文案都在 `series` / `labels` / `instants` 里；换一份就整块重画。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldDraw, curves, macroCurves, forming, hidden, text.noData, text.forming, grid, labels, instants, visible.map(id => id).join('|')])

  // 唯一销毁点：组件卸载（或换了宿主节点）。切页、数据变化都不销毁实例。
  useEffect(() => () => {
    chartRef.current?.dispose()
    chartRef.current = null
  }, [])

  const applyZoom = (next: Zoom): void => {
    zoomRef.current = next
    setZoom(next)
    chartRef.current?.dispatchAction({ type: 'dataZoom', start: next.start, end: next.end })
  }
  /**
   * 触控板上「左右滑动移窗口」：两指横滑（wheel 只带 deltaX）。
   *
   * 为什么自己接而不用 ECharts 的 `moveOnMouseWheel`：那条一开，**竖向**滚轮也会平移图，
   * 页面就滚不动了（用户 2026-11-27 报过「整页滑不动、图反而乱缩」）。这里按轴区分：
   * 竖向留给页面、捏合（`ctrlKey`）留给 ECharts、只有横向被这条吃掉。
   * 监听器必须 `passive: false`（React 的合成 wheel 是被动的，调不动 `preventDefault`）。
   */
  useEffect(() => {
    const element = plotRef.current
    if (element === null) return undefined
    const onWheel = (event: WheelEvent): void => {
      // 捏合缩放由 ECharts 的 `dataZoom` 负责（键盘与它共用同一份视窗状态）。
      if (event.ctrlKey) return
      // 竖向（或斜着但以竖向为主）是滚页面：一个字节都不碰。
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return
      // 横向手势归这张图：先吃掉，别让宿主把它当成「侧滑返回」。整段时没有可移的，但也不放行。
      event.preventDefault()
      const next = panWindowByWheel(zoomRef.current, event.deltaX, element.clientWidth)
      if (next !== zoomRef.current) applyZoom(next)
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
    // `applyZoom` 只碰 ref 与 setState，第一帧那份就够了；重建监听器反而会漏事件。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** 键盘缩放：以视窗中心为锚，最少留三格（与 ECharts 的 `minValueSpan` 同一个口径）。 */
  const zoomBy = (factor: number): void => {
    const current = zoomRef.current
    const minSpan = grid.length < 2 ? 50 : 100 / (grid.length - 1) * CROSS_ASSET_MIN_ZOOM_SPAN
    const span = Math.min(100, Math.max(minSpan, (current.end - current.start) * factor))
    const center = (current.start + current.end) / 2
    const start = Math.min(Math.max(0, center - span / 2), 100 - span)
    applyZoom({ start, end: start + span })
  }
  /** 事件竖线按视窗摆位：视窗外的整条不画（画出来会挤在图边）。 */
  const eventPercent = (atMs: number): number | undefined => {
    const first = grid[0]
    const last = grid[grid.length - 1]
    if (first === undefined || last === undefined) return undefined
    return linePercentInWindow({ atMs, firstMs: first, lastMs: last, zoom })
  }
  /**
   * 事件竖线要落在 ECharts 的**数据区**里，不是整块绘图区：库在左右各留了内边距（`CROSS_ASSET_CHART_GRID`），
   * 拿整宽百分比去摆会跟曲线错开（探针 2026-11-27 量到左端差 46px、右端差 16px）。
   *
   * 做法是一条**定位轨道**：轨道自己左缩 46、右缩 16，竖线在里面按百分比摆。这样两端内边距只在一处
   * （`CROSS_ASSET_CHART_GRID`）声明，竖线跟曲线共用同一套坐标，缩放时一起动；也不用 `calc()` 的乘除——
   * 那条写法在 CSS 引擎里支持不一（happy-dom 直接解析成空串）。
   */
  /** 数据区宽（扣掉 ECharts 左右的内边距）——竖线百分比与名字在图上的横坐标都按这一块算。 */
  const trackWidth = Math.max(0, (plotWidth || OFFLINE_CHART_SIZE.width) - CROSS_ASSET_CHART_GRID.left - CROSS_ASSET_CHART_GRID.right)
  const drawnEvents = (events ?? []).flatMap(line => {
    const left = eventPercent(line.atMs)
    return left === undefined ? [] : [{ line, left }]
  })
  const eventLayout = { leftInset: CROSS_ASSET_CHART_GRID.left, trackWidth } as const
  const eventPlacements = placeEventLabels(drawnEvents.map(entry => ({ leftPercent: entry.left, label: entry.line.label })), eventLayout)
  /** 键盘读数：把浮层移到这一格，并让读屏念出来（ECharts 的浮层本身不读屏）。 */
  const inspect = (index: number): void => {
    if (grid.length === 0) return
    const next = Math.min(grid.length - 1, Math.max(0, index))
    setInspected(next)
    chartRef.current?.dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: next })
  }
  const inspectedText = inspected === null ? '' : [
    instants[inspected] ?? '',
    ...visible.map(id => {
      const points = new Map(pointsOfLine(curves, macroCurves, id).map(point => [Date.parse(point.at), point.returnPercent]))
      const tail = isCryptoLine(id) ? forming?.[id as CrossAssetId] : undefined
      const at = grid[inspected]
      const value = at !== undefined && tail && Date.parse(tail.at) === at ? tail.returnPercent : (at === undefined ? null : points.get(at) ?? null)
      return `${labelOf(id)} ${value === null || value === undefined ? text.noData : formatReturnPercent(value)}`
    })
  ].join('；')

  return <div className="mi-cross-asset__chart">
    <div className="mi-cross-asset__legend">{listed.map(id => (
      // 本段没有可比数据的那一条不是控件：这条线本来就没有画出来，点它没有任何可见结果，留着就是假控件
      // （界面设计 2026-11-16）。它只说这条线的数据怎么了——没有颜色点、不可点、没有按下态；
      // 为什么没有仍在图标题那颗 ⓘ 里，不在这里开第二个入口。有数据的照旧是切换按钮。
      withoutComparableData.includes(id)
        ? <span className="mi-cross-asset__legend-no-data" data-asset={id} data-no-comparable-data={id} key={id}>
            {labelOf(id)}<small>{text.lineNoComparableData}</small>
          </span>
        : <Button key={id} type="text" size="small" data-asset={id} aria-pressed={visible.includes(id)} disabled={visible.length === 1 && visible.includes(id)}
            onClick={() => setHidden(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id])}><i />{labelOf(id)}</Button>
    ))}
    {/* 换人不是一条线：它是图上一枚菱形。所以这一项不是控件（没有按下态、点它没有可见结果）。 */}
    {crossingMarks.length === 0 ? null : <span className="mi-cross-asset__legend-crossing" data-cross-asset-crossing>
      <i className="mi-cross-asset__legend-crossing-sep" />{text.crossingLegend}
    </span>}</div>
    <div className="mi-cross-asset__chart-area">
      {/*
        事件名字住在**绘图区上方这条带子**里（用户 2026-11-28 定）：名字画在曲线上就会盖住走势。
        带子按用到的行数长高，一点曲线都不挡；每块名字居中在自己那条竖线正上方，第一格/最后一格往里让，
        相邻两块有交叠就上下叠一行（`placeEventLabels`）。名字是**控件**（可聚焦、点了打开事件详情），
        曲线区里的那条竖线只是标记，不再单独接指针——一件事一个入口。
      */}
      <CrossAssetEventLabelBand bandRef={bandRef} drawnEvents={drawnEvents} placements={eventPlacements}
        text={text} formatTime={formatTime} {...(onSelectEvent === undefined ? {} : { onSelectEvent })} />
      <div className="mi-cross-asset__chart-frame">
        {/*
          一次手势只归一个东西：从图上按下去的拖动是**平移视窗**，不许再被外面那层「拖抽屉」接走——
          窄档里那一层挂在整页的 `pointerdown` 上，横向拖过阈值就把 AI 结论抽屉拉开（用户 2026-11-27：
          「这个拖动的事件和旁边抽屉拖动的事件重复了」）。停在这里的是 React 的冒泡，ECharts 自己那层
          原生监听在更里面，平移照旧。
        */}
        <div className="mi-cross-asset__plot" data-cross-asset-plot role="group" aria-label={text.chart} tabIndex={0} ref={plotRef}
          data-zoom={zoom.start > 0 || zoom.end < 100 ? 'true' : 'false'}
          onPointerDown={event => event.stopPropagation()}
          onDoubleClick={() => applyZoom(FULL_ZOOM)}
          onKeyDown={event => {
            if (event.key === '+' || event.key === '=') { event.preventDefault(); zoomBy(1 / 1.15); return }
            if (event.key === '-') { event.preventDefault(); zoomBy(1.15); return }
            if (event.key === '0') { event.preventDefault(); applyZoom(FULL_ZOOM); return }
            if (event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
              event.preventDefault()
              const span = zoomRef.current.end - zoomRef.current.start
              const shift = (event.key === 'ArrowLeft' ? -1 : 1) * span * .2
              const start = Math.min(Math.max(0, zoomRef.current.start + shift), 100 - span)
              applyZoom({ start, end: start + span })
              return
            }
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); inspect((inspected ?? 0) + (event.key === 'ArrowLeft' ? -1 : 1)); return }
            if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); inspect(event.key === 'Home' ? 0 : grid.length - 1) }
          }}>
          {/*
            绘图区交给 ECharts：折线、竖轴刻度、浮层翻边、捏合缩放与拖动平移都是它现成的那一套——
            上一版自己算浮层位置与刻度，真机上「浮层比图还大、刻度压在曲线上」，用户 2026-11-27 报的
            就是那个。事件竖线仍是**我们的按钮**（可聚焦、带读屏名、点了打开事件详情），摆在一条缩到
            数据区的轨道里（见 `drawnEvents` 上面那段），所以它跟曲线同一套坐标，缩放时一起动。
          */}
          <div ref={hostRef} className="mi-cross-asset__plot-canvas" aria-hidden="true" />
          {/* 竖线只是标记：位置与曲线同一套坐标，每画完一帧由 `syncEventLines` 摆一次。名字在上面那条带子里。 */}
          {drawnEvents.length === 0 ? null : <div ref={trackRef} className="mi-cross-asset__event-track"
            style={{ left: `${CROSS_ASSET_CHART_GRID.left}px`, right: `${CROSS_ASSET_CHART_GRID.right}px` }} aria-hidden="true">
            {drawnEvents.map(({ line, left }) => <i
              className="mi-cross-asset__event-line"
              data-event-marker={line.atMs}
              data-event-label={line.label}
              data-kind={line.kind === 'expiry' ? 'expiry' : 'release'}
              data-published={line.published ? 'true' : 'false'}
              key={line.atMs}
              style={{ left: `${left}%` }}
            />)}
          </div>}
          {eventsCollapsed && eventsCollapsed > 0
            ? <p className="mi-cross-asset__event-line-note">{text.eventsCollapsed.replace('{count}', String(eventsCollapsed))}</p>
            : null}
        </div>
      </div>
      {latestCrossingSentence === undefined ? null : <p className="mi-cross-asset__crossing-latest" data-cross-asset-crossing-latest>{latestCrossingSentence}</p>}
      {/* 键盘读数：ECharts 的浮层不读屏，这里把同一格的值念出来。 */}
      <p className="mi-cross-asset__sr-only" aria-live="polite" data-cross-asset-readable>{inspectedText}</p>
    </div>
  </div>
}