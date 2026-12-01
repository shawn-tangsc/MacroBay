import type { ComposeOption } from 'echarts/core'
import type { LineSeriesOption } from 'echarts/charts'
import type { DataZoomComponentOption, GridComponentOption, MarkLineComponentOption, MarkPointComponentOption, TooltipComponentOption } from 'echarts/components'

import type { CrossAssetChartFonts, CrossAssetChartPalette } from './crossAssetChartTheme'

/**
 * 同起点收益率图的 ECharts 选项：**纯函数**（数据进、option 出）。
 *
 * 为什么是纯函数：用例直接断 option（几条线、断点在哪、虚线在哪一格、浮层写什么），不用去读
 * SVG/canvas 内部结构——那种断言只是在测「某个 class 出现过」，改一次实现就假绿一次。
 *
 * 口径不变：`values` 是**已经算好的同起点收益率**（距整段窗口起点的百分比），放大只是换视窗，
 * 一个数都不重算；竖轴由 ECharts 按可见区间自动定标。
 */

/** 只组合这张图用到的系列与组件：按需注册，不整包引 ECharts。 */
export type CrossAssetChartOption = ComposeOption<
  LineSeriesOption | GridComponentOption | TooltipComponentOption | MarkLineComponentOption
  | MarkPointComponentOption | DataZoomComponentOption
>

export type CrossAssetChartPoint = number | null

export type CrossAssetChartSeriesInput = Readonly<{
  id: string
  name: string
  color: string
  /** 同起点收益率（%），与横轴逐格对齐；`null` 是那天没有可比数据（断线，不插 0）。 */
  values: readonly CrossAssetChartPoint[]
  /** 仍在形成的那一点落在横轴的哪一格：从上一格画到它，虚线 + 圆点。 */
  formingIndex?: number
}>

/**
 * 图上要标的一枚「相对强弱换人」：落在横轴哪一格、y 取哪。
 *
 * `y` 由调用方从**正在画的那两条序列**算出来（交点附近的值），选项这边只负责画——把两条腿的收益
 * 塞进记录再让选项自己算，等于允许标记浮在曲线之外（契约的校验注释里写着这一条）。
 */
export type CrossAssetChartCrossing = Readonly<{ label: string; y: number }>

export type CrossAssetChartCopy = Readonly<{
  /** 浮层里某条线那一格没有值。 */
  noData: string
  /** 悬停在未闭合的那一格时，浮层头那句「实时未闭合」。 */
  forming: string
}>

export type CrossAssetChartInput = Readonly<{
  /** 横轴刻度（紧凑口径，已按读者时区格式化好；选项里不再碰时区）。 */
  labels: readonly string[]
  /** 浮层头：每一格的完整时刻。 */
  instants: readonly string[]
  series: readonly CrossAssetChartSeriesInput[]
  /** 视窗百分比（0–100），由组件的 `dataZoom` 状态给。 */
  zoom: Readonly<{ start: number; end: number }>
  theme: Readonly<{ palette: CrossAssetChartPalette; fonts: CrossAssetChartFonts }>
  copy: CrossAssetChartCopy
  /** 这一窗要标的换人（每对至多一枚，已由快照收敛）。空数组与缺席同义：不画、不留占位。 */
  crossings?: readonly CrossAssetChartCrossing[]
}>

/** 收益率的口径只有一处：两位小数、带符号，接近 0 时写 `<0.01%` 而不是 `0.00%`。 */
export function formatReturnPercent(value: number): string {
  if (value === 0) return '0.00%'
  const magnitude = Math.abs(value) < .01 ? '<0.01' : Math.abs(value).toFixed(2)
  return `${value < 0 ? '−' : '+'}${magnitude}%`
}

/** 视窗最少留三个格：再窄下去线就是一根竖线，读者也认不出它对应哪一段。 */
export const CROSS_ASSET_MIN_ZOOM_SPAN = 2

/**
 * 绘图区的内边距（px）。**这是唯一出处**：选项里的 `grid` 用它，事件竖线按它把百分比换算成数据区里的
 * 位置（`CrossAssetReturnChart` 的 `calc`）——两边各写一份，线就会跟曲线错开（2026-11-27 探针量到 15px）。
 *
 * `containLabel` 是关的，所以左 46 就是数据区的左缘，不会因为刻度文字宽度变化而漂移。
 */
export const CROSS_ASSET_CHART_GRID = { left: 46, right: 16, top: 10, bottom: 22 } as const

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/gu, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character] ?? character)
}

export function crossAssetChartOption(input: CrossAssetChartInput): CrossAssetChartOption {
  const { labels, instants, series, zoom, theme, copy, crossings = [] } = input
  const { palette, fonts } = theme

  return {
    // 每来一份快照就整块重画：动画会让「哪条线在动」变成噪音。
    animation: false,
    // 宽度由容器给（`echarts.init`），这里只声明「按容器自适应」。
    grid: { ...CROSS_ASSET_CHART_GRID, containLabel: false },
    xAxis: {
      type: 'category',
      data: [...labels],
      boundaryGap: false,
      // 竖线由 yAxis 的 splitLine 负责；横轴只留一条底边，刻度日期不旋转。
      axisLine: { lineStyle: { color: palette.grid } },
      axisTick: { show: false },
      axisLabel: { color: palette.muted, fontSize: fonts.meta, hideOverlap: true }
    },
    yAxis: {
      type: 'value',
      // 竖轴按**可见区间**自动定标：放大以后形状才摊得开（不重算的话五条还是压在一条平线上）。
      scale: false,
      axisLabel: { color: palette.muted, fontSize: fonts.meta, formatter: (value: number) => formatReturnPercent(value) },
      splitLine: { lineStyle: { color: palette.grid } }
    },
    /**
     * 缩放：**只认捏合**（浏览器把触控板两指捏合送成带 `ctrlKey` 的 wheel）。
     * 两指平移、鼠标滚轮都不带它，那是「滚页面」，图上不许拦——拦了就是页面滚不动、图反而乱缩
     * （用户 2026-11-27 真机报的「你这啥呀」）。
     */
    dataZoom: [{
      type: 'inside',
      xAxisIndex: 0,
      start: zoom.start,
      end: zoom.end,
      zoomOnMouseWheel: 'ctrl',
      moveOnMouseMove: true,
      moveOnMouseWheel: false,
      // 视窗外的点被过滤掉，竖轴才会跟着可见区间重算。
      filterMode: 'filter',
      minValueSpan: CROSS_ASSET_MIN_ZOOM_SPAN
    }],
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'line', lineStyle: { color: palette.muted, width: 1, type: 'dashed' } },
      backgroundColor: palette.surface,
      borderColor: palette.grid,
      borderWidth: 1,
      padding: [8, 10],
      // 浮层不许超出图框：ECharts 自己翻边，不用我们再算一遍（上一版把这块算错过一次）。
      confine: true,
      textStyle: { color: palette.text, fontSize: fonts.body },
      formatter: (params: unknown) => {
        const list = Array.isArray(params) ? params : [params]
        const first = list[0] as { dataIndex?: number } | undefined
        const index = first?.dataIndex ?? 0
        const formingIndex = series.find(candidate => candidate.formingIndex === index)?.formingIndex
        const header = escapeHtml(instants[index] ?? '')
        const rows = list
          // 虚线那条只是把最后一格画成虚线，数值已经在它自己的线上报过，这里不再重复一行。
          .filter(param => !String((param as { seriesId?: string }).seriesId ?? '').endsWith('·forming'))
          .map(param => {
            const entry = param as { seriesName?: string; value?: unknown; color?: string }
            const value = typeof entry.value === 'number' ? formatReturnPercent(entry.value) : copy.noData
            const marker = `<i style="display:inline-block;width:12px;height:0;border-top:2px solid ${entry.color ?? 'currentColor'};margin-right:6px;"></i>`
            return `<div>${marker}${escapeHtml(entry.seriesName ?? '')}<b style="float:right;margin-left:12px;">${escapeHtml(value)}</b></div>`
          })
        const forming = formingIndex === index ? `<div style="opacity:.7;">${escapeHtml(copy.forming)}</div>` : ''
        return `<div>${header}${forming}</div>${rows.join('')}`
      }
    },
    series: series.flatMap(entry => {
      const line: LineSeriesOption = {
        id: entry.id,
        name: entry.name,
        type: 'line',
        data: [...entry.values],
        // 没有可比数据的那天断线，不连、也不补 0。
        connectNulls: false,
        showSymbol: false,
        lineStyle: { color: entry.color, width: 1.6 },
        itemStyle: { color: entry.color },
        emphasis: { disabled: true },
        // 零线：同起点收益率的分界，五条线的公共参照。
        markLine: entry === series[0]
          ? { silent: true, symbol: 'none', label: { show: false }, lineStyle: { color: palette.grid, width: 1, type: 'solid' }, data: [{ yAxis: 0 }] }
          : undefined,
        /**
         * 相对强弱换人：**空心菱形**（界面设计 2026-11-29 签的 A 版）。只挂在第一条线上——每条线各挂
         * 一枚就是五个菱形。`silent: true` + 不开 label：它不是控件，也不该抢曲线的浮层。
         */
        markPoint: entry === series[0] && crossings.length > 0
          ? {
            silent: true,
            symbol: 'diamond' as const,
            symbolSize: 9,
            label: { show: false },
            // 空心：没有填充，只有描边。
            itemStyle: { color: 'transparent', borderColor: palette.text, borderWidth: 2 },
            // 标记点的契约要求每项带 `name`（浮层里用它），这里给的就是那一格的刻度文案。
            data: crossings.map(crossing => ({ name: crossing.label, coord: [crossing.label, crossing.y] }))
          }
          : undefined
      }
      if (entry.formingIndex === undefined || entry.formingIndex < 1) return [line]
      // 未闭合那一段：从上一格画到这一格，虚线 + 圆点。放在单独一条系列里，形状才能和实线分开。
      const dashed: LineSeriesOption = {
        id: `${entry.id}·forming`,
        name: entry.name,
        type: 'line',
        data: entry.values.map((value, index) => index === entry.formingIndex || index === entry.formingIndex! - 1 ? value : null),
        connectNulls: true,
        showSymbol: true,
        symbol: 'circle',
        symbolSize: 6,
        lineStyle: { color: entry.color, width: 1.6, type: 'dashed' },
        itemStyle: { color: entry.color, borderColor: palette.surface, borderWidth: 1 },
        emphasis: { disabled: true }
      }
      return [line, dashed]
    })
  }
}