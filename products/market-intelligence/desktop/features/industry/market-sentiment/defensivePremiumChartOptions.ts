import type { ComposeOption } from 'echarts/core'
import type { LineSeriesOption } from 'echarts/charts'
import type { GridComponentOption, TooltipComponentOption } from 'echarts/components'

import type { FearGreedSeriesPoint, OptionSkewSeriesPoint } from '../../../../contracts/intelligenceQueryContracts'
import { CHART_FONT_FAMILY as FONT } from './defensivePremiumChartTheme'
import type { ChartFonts, ChartPalette } from './defensivePremiumChartTheme'
import { fitSkewAxis } from './skewAxisFit'
import type { VolatilityOverlay } from './defensivePremiumVolatility'

// 主题（字号/色板读取）与刻度拟合各自单独一份：这个文件贴着 500 行硬线，公共面仍从这里转出。
export { CHART_FONTS_FALLBACK, readChartFonts, readChartPalette } from './defensivePremiumChartTheme'
export type { ChartFonts, ChartPalette, ChartTheme } from './defensivePremiumChartTheme'

/**
 * 合并卡三张图的 ECharts 选项：两条折线与一个仪表。
 *
 * 选项是**纯函数**（数据进、option 出），所以用例直接断 option——series 点数、轴名、颜色、
 * 平滑与面积——不用去读 canvas/SVG 内部结构，也就不再依赖「某个 class 出现过」这种假绿。
 *
 * 颜色从**宿主元素的 CSS 变量**读（门户色板定义在 `.mi-sample-surface` 上，深浅两套主题各自 remap），
 * 组件里不写死十六进制；没有样式表的环境（用例、离屏首帧）才退回下面这组深色值。
 */

/** 只组合这三张图用到的系列与组件：按需注册，不整包引 ECharts。 */
export type ChartOption = ComposeOption<
  LineSeriesOption | GridComponentOption | TooltipComponentOption
>

/**
 * 图从第 3 个点起才画：1–2 个点连不成线，坐标轴还会塌成一条（实测刻度竖排、网格铺满整格）。
 * 同一个数也决定「连线」的门槛：3 个点起就画折线。
 */
export const CHART_MIN_POINTS = 3

/** 超过这个点数就不画圆点：点挨得太密会连成「虚线」，读者以为那是另一种线型。 */
export const CHART_SYMBOL_MAX_POINTS = 7

/** 恐惧贪婪那条线的门槛维持原值：这一半不改。 */
const CHART_LINE_MIN_POINTS = 5
/** 偏斜的连线门槛：2 个真实读数之间那段就是事实，画出来；1 个点只画点（Chief 2026-11-23）。 */
const CHART_LINE_MIN_SKEW_POINTS = 2
const CHART_WINDOW_DAYS = 30

/**
 * 两张图的 Y 轴档数，**一处定义**（用户 2026-12-09：同一张卡里两张图像两套尺子）。
 * 取 4：右图数据在 6.8–24.8，3 档只剩 24.8/14.8/4.8 那种粗刻度；左图 0–100 分 4 档是 0/25/50/75/100。
 * 两图都读这一个常量，谁也不许再写一份。
 */
const CHART_Y_AXIS_SPLIT_NUMBER = 4


/** 偏斜：图位 168 里扣掉上面 12、下面 24（日期），中间 132 给曲线。
 *  单位名 2026-11-22 起重排：不再画在图里，改由读数字与行名带出（`10.9 百分点`）。 */
// 左 **24** 且 `containLabel: false`（用户 2026-12-09 真机：「走势图左边间距太大」）。
// `containLabel: true` 时 ECharts 会在 `left` 之外**再让出标签宽度**，「100」到曲线被撑了两遍
// （真机看着约 60，而 `left` 写的是 24）。关掉之后 `left` 就是「容器左缘 → 绘图区左缘」的确定距离。
// 左 24 的由来：`100` 三个字按 11px 约 19 宽，留约 5 的呼吸；被裁就加到 28，不回 32。
// 这是**绘图留白**，不是间距——
// 它按标签实测宽度定，不是主档值：`100` 三个字符加 8 的间距约 24，再多就是白留的。
// 底线是「三位数不许被裁」：真机上 100 若贴边或压线，退 26，不回 32。
const SKEW_GRID = { left: 24, right: 0, top: 12, bottom: 2, containLabel: false } as const

/**
 * 恐惧贪婪的留白：左右下三项维持改造前那套，上 34 → 12（量程 `指数 0–100` 挪到行名后缀，图里不再有那行字）。
 *
 * 底部 24 → 2（界面 2026-11-24 紧凑化，用户要「图下名字贴上去」）：实测这 2 就是「日期字形底到图位底」，
 * 24 的时候是 23——那 23 全是不用的空，图下名字被推得离图 30 多。再收到 0 只剩 1.5 的余量，不省。
 *
 * 用户 2026-11-22 的截图里中列的 `100/50/0` 与首个日期被左列压住：这版 ECharts 6 不认
 * `containLabel`（会警告并要求改用 outerBounds），所以只能显式留出刻度与日期的落脚处——
 * 三个字符的 `100` 加 8 的间距约 32。左列自己也限宽 176，两头一起保证不越界。
 */
// 右 0：右缘要吃到图位边（= 卡边 − 12），呼吸由卡根 padding 负责；见下方 alignMaxLabel 那段。
const FEAR_GREED_GRID = { left: 24, right: 0, top: 12, bottom: 2, containLabel: false } as const

function axisLabelFormatter(day: string): string {
  // 源日就是 `YYYY-MM-DD`：只印月-日，不换算时区、不带钟点。
  return day.slice(5)
}

function lineTooltip(palette: ChartPalette, fonts: ChartFonts, name: string, suffix: string): ChartOption['tooltip'] {
  return {
    trigger: 'axis',
    axisPointer: { type: 'line', lineStyle: { color: palette.muted, width: 1 } },
    backgroundColor: palette.surface,
    borderColor: palette.axis,
    borderWidth: 1,
    padding: [8, 10],
    textStyle: { color: palette.text, fontSize: fonts.body, fontFamily: FONT },
    extraCssText: 'border-radius: 6px;',
    formatter: (params) => {
      const first = Array.isArray(params) ? params[0] : params
      const value = first && 'value' in first ? first.value : ''
      const day = first && 'axisValue' in first ? String(first.axisValue) : ''
      return `${day}<br/>${name} ${String(value)}${suffix}`
    }
  }
}

/**
 * 恐惧贪婪这张图**维持改造前的样子**：数据驱动的横轴、0/100 固定量程、50 那条参考线与「中性」。
 * 2026-11-22 用户指出这一半本来就是现成的，不该被新规矩带着改——所以它和偏斜**不共用**
 * 任何坐标轴配置，将来改偏斜也不会再碰到它。
 */
export function fearGreedChartOption(input: {
  points: readonly FearGreedSeriesPoint[]
  palette: ChartPalette
  fonts: ChartFonts
  /**
   * 叠线（用户 2026-12-13）：给了就画归一化的两条线、单轴倍数轴；
   * 不给（VIX 缺 / 读不到）就维持原来那张 0–100 的走势，整块叠线不画。
   */
  overlay?: VolatilityOverlay
  /** 100 参考线的 label（i18n 键解析后的原文；不传就不画这条线）。 */
  baselineLabel?: string
}): ChartOption {
  const { palette, fonts } = input
  if (input.overlay !== undefined) {
    return volatilityChartOption(input.overlay, palette, fonts, input.baselineLabel)
  }
  const days = input.points.map(point => point.day)
  const values = input.points.map(point => point.score)
  const drawsLine = values.length >= CHART_LINE_MIN_POINTS
  return {
    animation: false,
    aria: { enabled: false },
    grid: { ...FEAR_GREED_GRID },
    tooltip: lineTooltip(palette, fonts, '恐惧与贪婪', ''),
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: [...days].reverse(),
      axisLine: { lineStyle: { color: palette.axis } },
      axisTick: { show: false },
      axisLabel: {
        color: palette.muted,
        fontSize: fonts.meta,
        fontFamily: FONT,
        // 6 而不是 10（界面 2026-11-24 紧凑化）：图内底部留白收到 2 之后，标签离图位底只剩 1，
        // 再小就会跨平台字体差 1px 被裁。
        margin: 6,
        // 末点那个日期必须印出来：读数写「截至 X」，轴上却停在 X 的前一天，读者只会读成「数据停在昨天」。
        // 和偏斜同一套索引——离末尾不足 2 天的 7 倍序号丢掉，给最后一天腾位置（ECharts 会为避让隐掉挤在一起的那个）。
        // 网格、0/100/50、「中性」那条线一概不动（Chief 2026-11-22 点头只改标签索引）。
        interval: (index: number) => dayLabelIndexes(days.length).has(index),
        formatter: axisLabelFormatter
      }
    },
    yAxis: {
      type: 'value',
      splitNumber: CHART_Y_AXIS_SPLIT_NUMBER,
      min: 0,
      max: 100,
      interval: 50,
      // 量程说明（`指数 0–100`）是行名后缀的一行字，不再画在轴顶（用户 2026-11-22 重排）。
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: palette.muted, fontSize: fonts.meta, fontFamily: FONT, margin: 8 },
      splitLine: { lineStyle: { color: palette.grid, type: 'dashed' } }
    },
    series: [{
      type: 'line',
      name: '恐惧与贪婪',
      data: [...values].reverse(),
      smooth: 0.22,
      symbol: 'circle',
      symbolSize: 4,
      // 点数一多，每个点都画出来会连成「虚线」；>7 只留线，≤7 才逐点画（用户 2026-11-22）。
      showSymbol: values.length <= CHART_SYMBOL_MAX_POINTS,
      lineStyle: { width: drawsLine ? 1.6 : 0, opacity: drawsLine ? 1 : 0, color: palette.line },
      itemStyle: { color: palette.line, borderColor: palette.surface, borderWidth: 1 },
      areaStyle: drawsLine ? { color: palette.line, opacity: 0.22 } : undefined,
      markLine: {
        silent: true,
        symbol: 'none',
        lineStyle: { color: palette.axis, type: 'dashed' as const, width: 1 },
        label: { show: true, position: 'insideEndTop' as const, formatter: '中性', color: palette.muted, fontSize: fonts.meta, fontFamily: FONT },
        data: [{ yAxis: 50 }]
      }
    }]
  }
}

/**
 * 叠线：两条曲线都归一化到窗口起点 = 100，**只有一根倍数轴**。
 *
 * 轴范围由 `buildVolatilityOverlay` 从数据算（两条序列 min/max 外扩到 20 的整数倍），这里不写常量；
 * VIX 在周末与假日的空点直接连过（`connectNulls`），不补前一日、不插值。
 */
function volatilityChartOption(
  overlay: VolatilityOverlay, palette: ChartPalette, fonts: ChartFonts, baselineLabel: string | undefined
): ChartOption {
  const tooltip = {
    trigger: 'axis' as const,
    backgroundColor: palette.surface,
    borderColor: palette.axis,
    borderWidth: 1,
    padding: [8, 10],
    textStyle: { color: palette.text, fontSize: fonts.body, fontFamily: FONT },
    extraCssText: 'border-radius: 6px;',
    formatter: (params: unknown) => {
      const rows = Array.isArray(params) ? params : [params]
      const day = rows[0] && typeof rows[0] === 'object' && 'axisValue' in rows[0] ? String((rows[0] as { axisValue: unknown }).axisValue) : ''
      const lines = rows.flatMap((row) => {
        if (row === null || typeof row !== 'object' || !('seriesName' in row) || !('value' in row)) return []
        const value = (row as { value: unknown }).value
        if (typeof value !== 'number') return []
        return [`${String((row as { seriesName: unknown }).seriesName)} ${value.toFixed(1)}`]
      })
      return `${day}<br/>${lines.join('<br/>')}`
    }
  }
  return {
    animation: false,
    aria: { enabled: false },
    grid: { ...FEAR_GREED_GRID },
    tooltip,
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: [...overlay.days],
      axisLine: { lineStyle: { color: palette.axis } },
      axisTick: { show: false },
      axisLabel: {
        color: palette.muted, fontSize: fonts.meta, fontFamily: FONT, margin: 6,
        interval: (index: number) => dayLabelIndexes(overlay.days.length).has(index),
        formatter: axisLabelFormatter
      }
    },
    yAxis: {
      type: 'value',
      splitNumber: CHART_Y_AXIS_SPLIT_NUMBER,
      min: overlay.axisMin,
      max: overlay.axisMax,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: palette.muted, fontSize: fonts.meta, fontFamily: FONT, margin: 8 },
      splitLine: { lineStyle: { color: palette.grid, type: 'dashed' } }
    },
    series: [
      {
        type: 'line',
        name: '恐惧与贪婪',
        data: [...overlay.fearGreed],
        smooth: 0.22,
        symbol: 'circle',
        symbolSize: 4,
        showSymbol: overlay.fearGreed.length <= CHART_SYMBOL_MAX_POINTS,
        lineStyle: { width: 1.6, color: palette.line },
        itemStyle: { color: palette.line, borderColor: palette.surface, borderWidth: 1 },
        areaStyle: { color: palette.line, opacity: 0.18 },
        // 100 参考线（用户 2026-12-13）：形状与老图那条 50 中性线完全一样，只是位置在 100、
        // label 走 i18n。它属于叠线，VIX 缺时整块不画，这条也不许单独留着。
        // label 锚**左端**（`insideStartTop`）：那句话是「起点 100」，起点就在窗口第一天的左缘。
        // 原先挂在右端（`insideEndTop`），真机上读起来像标在曲线中段，被当成另一个数的起点
        // （用户 2026-12-13）；标签位置与那句话的语义必须同端，用例钉死。
        ...(baselineLabel === undefined ? {} : {
          markLine: {
            silent: true,
            symbol: 'none',
            lineStyle: { color: palette.axis, type: 'dashed' as const, width: 1 },
            label: {
              show: true, position: 'insideStartTop' as const, formatter: baselineLabel,
              color: palette.muted, fontSize: fonts.meta, fontFamily: FONT
            },
            data: [{ yAxis: 100 }]
          }
        })
      },
      {
        type: 'line',
        name: 'VIX',
        data: [...overlay.vix],
        smooth: 0.22,
        symbol: 'circle',
        symbolSize: 4,
        showSymbol: overlay.vix.filter(value => value !== null).length <= CHART_SYMBOL_MAX_POINTS,
        connectNulls: true,
        lineStyle: { width: 1.6, color: palette.vix },
        itemStyle: { color: palette.vix, borderColor: palette.surface, borderWidth: 1 }
      }
    ]
  }
}

export function skewChartOption(input: {
  points: readonly OptionSkewSeriesPoint[]
  palette: ChartPalette
  fonts: ChartFonts
}): ChartOption {
  const values = input.points.map(point => point.riskReversal)
  const low = values.length > 0 ? Math.min(...values) : 0
  const high = values.length > 0 ? Math.max(...values) : 1
  // 1–2 个读数：点不贴轴底、也不贴刻度线（Chief 2026-11-23）；3 个点起维持原来那套刻度。
  const fit = fitSkewAxis(low, high, input.points.length < CHART_MIN_POINTS)
  return lineChartOption({
    days: input.points.map(point => point.day),
    values,
    name: '偏斜',
    suffix: ' 百分点',
    palette: input.palette,
    fonts: input.fonts,
    min: fit.min,
    max: fit.max,
    interval: fit.interval,
    gridLines: fit.gridLines,
    areaOpacity: 0.12
  })
}

/**
 * 日期轴 + 按日对齐的取值；窗口里没有数据的日子是 `null`（缺口就是缺口，不补 0）。
 *
 * 窗口**按实际数据跨度铺满**（首日…最新一天），最多 30 天：攒到 5 个读数时曲线铺满整格，
 * 而不是被钉死的 30 天挤到最右边一小条（用户 2026-11-22）。满 30 天自然就是 30 天窗口。
 * 无法解析最新一天时退回原样，让图至少能画出来。
 */
function pinnedWindow(days: readonly string[], values: readonly number[]): { days: string[]; values: Array<number | null> } {
  const newest = days[0]
  const newestMs = newest === undefined ? Number.NaN : Date.parse(`${newest}T00:00:00.000Z`)
  if (!Number.isFinite(newestMs)) return { days: [...days].reverse(), values: [...values].reverse() }
  const oldest = days[days.length - 1]
  const oldestMs = oldest === undefined ? Number.NaN : Date.parse(`${oldest}T00:00:00.000Z`)
  const spanDays = Number.isFinite(oldestMs)
    ? Math.min(CHART_WINDOW_DAYS, Math.max(1, Math.round((newestMs - oldestMs) / 86_400_000) + 1))
    : CHART_WINDOW_DAYS
  const byDay = new Map(days.map((day, index) => [day, values[index]]))
  const windowDays: string[] = []
  const windowValues: Array<number | null> = []
  for (let offset = spanDays - 1; offset >= 0; offset -= 1) {
    const day = new Date(newestMs - offset * 86_400_000).toISOString().slice(0, 10)
    windowDays.push(day)
    const value = byDay.get(day)
    windowValues.push(value === undefined ? null : value)
  }
  return { days: windowDays, values: windowValues }
}

/** 日期轴上要印的序号：首、尾、以及每隔 7 天（离末尾不足 2 天的那个丢掉）。 */
function dayLabelIndexes(length: number): Set<number> {
  const indexes = new Set<number>([0, length - 1])
  for (let index = 7; index < length - 2; index += 7) indexes.add(index)
  return indexes
}

const NICE_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10] as const

function lineChartOption(input: {
  days: readonly string[]
  values: readonly number[]
  name: string
  suffix: string
  palette: ChartPalette
  fonts: ChartFonts
  min: number
  max: number
  interval: number
  /** 填充透明度：只有偏斜传 0.12（窄量程里面积太厚，界面 2026-11-22）；恐惧贪婪维持 0.22。 */
  areaOpacity?: number
  /** 横向网格线的档位值（不含最上面那条边）：给了就用 markLine 画，Y 轴自己的 splitLine 关掉。 */
  gridLines?: readonly number[]
  /** 该刻度值带语义标签（目前只有恐惧贪婪的 50 = 中性）。 */
  neutralAt?: number
  neutralLabel?: string
}): ChartOption {
  const { palette, fonts } = input
  const drawsLine = input.values.length >= CHART_LINE_MIN_SKEW_POINTS
  // X 轴钉住**整个 30 天窗口**：窗口首日 = 最新一天往前 29 天。跟着数据收缩会让 3 个点铺满整格，
  // 一格当 30 天读；1 个点时范围缩到 0，竖线糊满屏就是这么来的。缺的日子留空，不补值。
  const window = pinnedWindow(input.days, input.values)
  return {
    animation: false,
    aria: { enabled: false },
    grid: { ...SKEW_GRID },
    tooltip: lineTooltip(palette, fonts, input.name, input.suffix),
    xAxis: {
      type: 'category',
      // 少于 3 个读数时让每档占满整格（boundaryGap: true）：点落在档位中间，不贴在绘图区左右边上。
      // 只有 1 个读数时，点和它自己的日期都在中间；2 个读数时点在 1/4 与 3/4，不再像被边框裁掉
      // （用户 2026-11-23 看 2 点那张：右点正压在右下角）。3 个点起按真实跨度铺满。
      boundaryGap: window.days.length < CHART_MIN_POINTS,
      data: window.days,
      axisLine: { lineStyle: { color: palette.axis } },
      axisTick: { show: false },
      axisLabel: {
        color: palette.muted,
        fontSize: fonts.meta,
        fontFamily: FONT,
        // 6 而不是 10（界面 2026-11-24 紧凑化）：图内底部留白收到 2 之后，标签离图位底只剩 1，
        // 再小就会跨平台字体差 1px 被裁。
        margin: 6,
        // 首尾 + 每 7 天一个，够读又不挤。落在末尾两天内的那个 7 倍序号要丢掉，
        // 否则它和「最后一天」挤在一起、ECharts 会把最后一天藏起来（读者看不到截至那天）。
        interval: (index: number) => dayLabelIndexes(window.days.length).has(index),
        /* 末点日期靠**左**对齐到自己的刻度（用户 2026-12-09：右图右边空一大块）：
           默认居中会让最后一天的字向右多出半个标签宽，`right` 就只能留 16/28 去接它——
           那正是两张图右边对不齐的来源。靠左之后 `right` 收到 **0**——图位容器右缘本身就是
           「卡边 − 12」（卡根 padding 给的），右侧的呼吸由那 12 负责，图内再留一层就是
           用户说的「一层一层叠边距」。端点在真机上若偏挤，只许调曲线绘制层的内缩，
           **不许把 right 加回来**。 */
        alignMaxLabel: 'right' as const,
        formatter: axisLabelFormatter
      },
      // 竖向网格线一条都不要：日期轴上的竖线只会和曲线抢注意力。
      splitLine: { show: false }
    },
    yAxis: {
      type: 'value',
      splitNumber: CHART_Y_AXIS_SPLIT_NUMBER,
      min: input.min,
      max: input.max,
      interval: input.interval,
      // 单位不进图里（用户 2026-11-22 重排）：偏斜的「百分点」在读数字，量程在行名后缀。
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: {
        color: palette.muted,
        fontSize: fonts.meta,
        fontFamily: FONT,
        margin: 8,
        // 中性那一档直接把语义写进标签，避免同一件事在一张图里说两遍。
        formatter: (value: number) => input.neutralAt !== undefined && value === input.neutralAt && input.neutralLabel
          ? `${value} · ${input.neutralLabel}`
          : String(value)
      },
      splitLine: input.gridLines === undefined
        ? { lineStyle: { color: palette.grid, type: 'dashed' } }
        : { show: false }
    },
    series: [{
      type: 'line',
      name: input.name,
      data: window.values,
      // 点少时把线隐掉（只留点），一个点都不编。
      smooth: 0.22,
      symbol: 'circle',
      symbolSize: 4,
      // 点数一多，每个点都画出来会连成「虚线」；>7 只留线，≤7 才逐点画（用户 2026-11-22）。
      showSymbol: input.values.length <= CHART_SYMBOL_MAX_POINTS,
      lineStyle: { width: drawsLine ? 1.6 : 0, opacity: drawsLine ? 1 : 0, color: palette.line },
      itemStyle: { color: palette.line, borderColor: palette.surface, borderWidth: 1 },
      // 淡面积：同一个线色加透明度，不另造一份品牌色的 rgba。
      // 3 个点起才铺面积：2 个点的面积只是点下面一块三角，右端还会多出一条竖边（用户看图像一堵墙）。
      areaStyle: input.values.length >= CHART_MIN_POINTS
        ? { color: palette.line, opacity: input.areaOpacity ?? 0.22 }
        : undefined,
      ...(input.gridLines === undefined ? {} : {
        markLine: {
          silent: true,
          symbol: 'none',
          label: { show: false },
          lineStyle: { color: palette.grid, type: 'dashed' as const, width: 1 },
          data: input.gridLines.map(value => ({ yAxis: value }))
        }
      })
    }]
  }
}
