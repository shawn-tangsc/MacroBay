import { longShortRatioPolicy, type LongShortRatioPoint, type LongShortRatioResult, type LongShortRatioSeriesId } from '../../../../contracts/longShortRatio'

/**
 * 多空比三条线的几何与文案数据（纯函数，无 React）。
 *
 * 三条线共用**一个** y 轴：它们都是「多 ÷ 空」的比值，同一刻度可比；`1.0` 是平衡线，
 * 不是「中性值」——比值的绝对值不预示涨跌，读的是趋势与三条是否分化。
 *
 * 缺口不连线：相邻两点间隔超过两个桶（与契约的覆盖判据同一个数）就在这里断开，
 * 否则「7 天三条线」可以靠首末两点连成一条假直线。
 */
/** y 标签的一行：数值档由 `valueTicks` 来，`balance` 是 1.0 那条基准线（文案由调用点给）。 */
export type RatioYLabel = Readonly<{ y: number; label: string; kind: 'value' | 'balance' }>

/** 两个 y 标签至少隔这么远，否则下一个人只能看到两团墨。 */
export const RATIO_Y_LABEL_MIN_GAP = 14

export type RatioBox = Readonly<{ width: number; height: number; padding: Readonly<{ top: number; right: number; bottom: number; left: number }> }>

export const RATIO_BOX_PADDING = Object.freeze({ top: 14, right: 12, bottom: 18, left: 40 })
/** 相邻两点超过这个间隔就断开：两个桶，与 `coversRatioWindow` 同一个容忍度。 */
export const RATIO_GAP_BREAK_MS = 2 * longShortRatioPolicy.barMs
/**
 * 抗异常点的分位：取 2%–98%。一个尖点（真机那次大户账户比冲到 6.69）不该把整张图压平，
 * 它自己贴边标出来、读数进浮层。
 */
export const RATIO_DOMAIN_QUANTILE = 0.02

/**
 * y 轴域（2026-12-09）：三条线的全部值取 2%–98% 分位定上下界，再**把 1.0 一起算进去**、
 * 两端各留 8% 空白（至少 0.02）。页面图与卡面图共用这一处——两处各写一套，参考线就会
 * 一个停在 1.0/3.09/5.51、另一个停在 2/3/4/5（2026-12-09 真机）。
 *
 * 抗异常点是有意的：一个 6.69 的尖点不该把整张图压平，它自己贴边标出来。
 */
export function ratioDomainOf(values: readonly number[]): Readonly<{ minimum: number; maximum: number }> {
  if (values.length === 0) return Object.freeze({ minimum: 1, maximum: 1 })
  const sorted = [...values].sort((left, right) => left - right)
  const quantile = (fraction: number): number =>
    sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(fraction * (sorted.length - 1))))]!
  const qLow = Math.max(0, quantile(RATIO_DOMAIN_QUANTILE))
  const qHigh = quantile(1 - RATIO_DOMAIN_QUANTILE)
  const min = Math.min(qLow, 1)
  const max = Math.max(qHigh, 1)
  const padded = Math.max((max - min) * 0.08, 0.02)
  return Object.freeze({ minimum: Math.max(0, min - padded), maximum: max + padded })
}

export type RatioSeriesStyle = Readonly<{
  id: LongShortRatioSeriesId
  /** 线宽：主判据 2，背景两条 1.35（v3 定：靠线宽与线型分主次）。 */
  strokeWidth: number
  /** SVG `stroke-dasharray`：主判据实线，另两条虚线/点线。 */
  dash?: string
  /** 色板 token（已进 `sampleMode.css`）：不新造色值。 */
  colorVar: string
  /**
   * 图例样张的线型档：实线 / 点线 / 虚线各一种。
   * 色弱读者正是靠它分辨三条线，所以样张必须真的画出三种——用同一个条纹画两条等于没画。
   */
  dashStyle: 'solid' | 'dot' | 'dash'
}>

/** 图例顺序 = 主次顺序（大户持仓 → 大户账户 → 全市场账户）。 */
export const RATIO_SERIES_STYLE: readonly RatioSeriesStyle[] = Object.freeze([
  { id: 'topPositions', strokeWidth: 2, colorVar: 'var(--ratio-1)', dashStyle: 'solid' },
  { id: 'topAccounts', strokeWidth: 1.35, dash: '2 3', colorVar: 'var(--ratio-2)', dashStyle: 'dot' },
  { id: 'allAccounts', strokeWidth: 1.35, dash: '7 3', colorVar: 'var(--ratio-3)', dashStyle: 'dash' }
])

export type RatioPlot = Readonly<{
  /** 三条线各自的折线段：缺口处断成多段，每段一条 `d`。 */
  segments: Readonly<Record<LongShortRatioSeriesId, readonly string[]>>
  /** 1.0 平衡线的 y。 */
  balanceY: number
  /** y 轴上下界：**按分位定**且含 1.0（2026-12-07 真机：一个 6.69 的尖点把三条线压平）。 */
  domain: Readonly<{ min: number; max: number }>
  /** 落在 domain 之外的点：不撑轴，在图上贴边标出来，读数进浮层。 */
  outliers: readonly Readonly<{
    series: LongShortRatioSeriesId
    observedAt: string
    ratio: number
    x: number
    y: number
  }>[]
  /** 每个时间点的横坐标与三条线的值（含 y）：悬停/键盘读数用它，别在渲染层再算一套。 */
  samples: readonly Readonly<{
    at: string
    x: number
    values: Readonly<Record<LongShortRatioSeriesId, number | undefined>>
    y: Readonly<Record<LongShortRatioSeriesId, number | undefined>>
  }>[]
  /** x 轴五等分刻度（首末 + 中间三格），给轴标签用。 */
  ticks: readonly Readonly<{ x: number; at: string }>[]
  /**
   * y 轴三档读数（上/中/下）：三条线只有 `1.0` 一个标注时，读者看不出某条线现在是 1.65 还是 2.13
   * ——那正是这三条线要回答的事。刻度取 `domain` 的边与中点，两位小数够读（比值无量纲）。
   */
  valueTicks: readonly Readonly<{ y: number; label: string }>[]
  /**
   * 真正画出来的 y 标签：把 `valueTicks` 与 `1.0` 平衡线一起排，间距 >= 14px（一行字的行高），
   * 挤了就丢掉挡路的数值档，**`1.0` 永远保留**——它是这张图的判读基准（用户 2026-12-07 真机：
   * 截图里 `1.0` 与 `0.66` 叠在一起，两个都读不出）。
   */
  yLabels: readonly RatioYLabel[]
}>

/**
 * 把三条序列算成像素几何。`box` 是量到的容器宽高（按真实像素排布，不用固定 viewBox 缩放）。
 */
export function ratioPlot(result: Extract<LongShortRatioResult, { state: 'available' }>, box: RatioBox): RatioPlot {
  const { width, height, padding } = box
  const left = padding.left
  const right = Math.max(left + 1, width - padding.right)
  const top = padding.top
  const bottom = Math.max(top + 1, height - padding.bottom)

  const times = longShortRatioPolicy.series.flatMap((id) => result.points[id].map((point) => Date.parse(point.observedAt)))
  const first = Math.min(...times)
  const last = Math.max(...times)
  const span = Math.max(1, last - first)
  const xOf = (ms: number) => left + ((ms - first) / span) * (right - left)

  const values = longShortRatioPolicy.series.flatMap((id) => result.points[id].map((point) => point.ratio))
  const { minimum: domainMin, maximum: domainMax } = ratioDomainOf(values)
  const yOf = (ratio: number) => bottom - ((ratio - domainMin) / (domainMax - domainMin)) * (bottom - top)

  const segments: Record<LongShortRatioSeriesId, readonly string[]> = { topPositions: [], topAccounts: [], allAccounts: [] }
  for (const id of longShortRatioPolicy.series) {
    segments[id] = pathSegments(result.points[id], xOf, yOf)
  }

  const ticks = Array.from({ length: 5 }, (_, index) => {
    const at = index === 0 ? first : index === 4 ? last : first + (span * index) / 4
    return { x: xOf(at), at: new Date(at).toISOString() }
  })

  const valueTicks = [domainMax, (domainMax + domainMin) / 2, domainMin].map((value) => ({
    y: yOf(value),
    label: value.toFixed(2)
  }))

  const balanceY = yOf(1)
  // 基准线**先占位**：它无条件保留，数值档再来让路。反过来排会让后到的基准压在数值档上。
  const yLabels: RatioYLabel[] = [{ y: balanceY, label: '', kind: 'balance' }]
  for (const tick of valueTicks) {
    const candidate: RatioYLabel = { y: tick.y, label: tick.label, kind: 'value' }
    if (yLabels.every((placed) => Math.abs(placed.y - candidate.y) >= RATIO_Y_LABEL_MIN_GAP)) yLabels.push(candidate)
  }
  yLabels.sort((left, right) => left.y - right.y)

  // domain 之外的点：贴边标出来，读数进浮层——它们的值不参与撑轴。
  const outliers: { series: LongShortRatioSeriesId; observedAt: string; ratio: number; x: number; y: number }[] = []
  const samples: {
    at: string; x: number
    values: Record<LongShortRatioSeriesId, number | undefined>
    y: Record<LongShortRatioSeriesId, number | undefined>
  }[] = []
  const byTime = new Map<string, {
    values: Record<LongShortRatioSeriesId, number | undefined>
    y: Record<LongShortRatioSeriesId, number | undefined>
  }>()
  for (const id of longShortRatioPolicy.series) {
    for (const point of result.points[id]) {
      const ratio = point.ratio
      if (ratio < domainMin || ratio > domainMax) {
        outliers.push({
          series: id, observedAt: point.observedAt, ratio, x: xOf(Date.parse(point.observedAt)),
          y: ratio > domainMax ? top : bottom
        })
      }
      const entry = byTime.get(point.observedAt) ?? {
        values: { topPositions: undefined, topAccounts: undefined, allAccounts: undefined },
        y: { topPositions: undefined, topAccounts: undefined, allAccounts: undefined }
      }
      entry.values[id] = ratio
      // 越界的点在视觉上贴边（不撑轴），所以它的 y 也贴边。
      entry.y[id] = Math.min(bottom, Math.max(top, yOf(ratio)))
      byTime.set(point.observedAt, entry)
    }
  }
  for (const [at, series] of [...byTime.entries()].sort((left, right) => left[0].localeCompare(right[0]))) {
    samples.push({ at, x: xOf(Date.parse(at)), values: series.values, y: series.y })
  }

  return {
    segments, balanceY, domain: { min: domainMin, max: domainMax }, ticks, valueTicks, yLabels,
    outliers: Object.freeze(outliers), samples: Object.freeze(samples)
  }
}

/** 一段连续点的 `d`；间隔超过 `RATIO_GAP_BREAK_MS` 就另起一段（缺口处不连线）。 */
function pathSegments(
  points: readonly LongShortRatioPoint[],
  xOf: (ms: number) => number,
  yOf: (ratio: number) => number
): readonly string[] {
  const segments: string[] = []
  let current: string[] = []
  let previous: number | undefined
  for (const point of points) {
    const ms = Date.parse(point.observedAt)
    const broken = previous !== undefined && ms - previous > RATIO_GAP_BREAK_MS
    if (broken && current.length > 0) {
      segments.push(current.join(' '))
      current = []
    }
    current.push(`${current.length === 0 ? 'M' : 'L'}${xOf(ms).toFixed(1)} ${yOf(point.ratio).toFixed(1)}`)
    previous = ms
  }
  if (current.length > 0) segments.push(current.join(' '))
  // 只有一个点连不成线：给一条零长路径（点本身由圆点画），不丢数据。
  return segments
}
