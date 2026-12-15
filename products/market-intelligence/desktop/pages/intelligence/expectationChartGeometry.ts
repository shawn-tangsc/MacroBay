import { formatShellCompactInstant, formatShellDay, shellTimeFormatPolicy } from '@platform/ui/time/shellTimeFormat'

import type { ExpectationEvent, ExpectationPoint } from './ExpectationChart'

/**
 * 期望曲线的**几何**：分箱、分段（空档断开不插值）、Y 轴定档、事件标注落位、日期轴、两条序列的点与会议日。
 *
 * 从 `ExpectationChart.tsx` 抽出来（那个文件顶到 500 行门禁，抽离而不是抬基线）：这里没有 React、
 * 没有交互状态，只有「给定宽高与两条序列，算出画在哪」。渲染与交互仍留在组件里。
 */
export const L = 52
export const RM = 12
/**
 * 绘图区在卡片里的左右内距：**只有这一份**。
 * 卡片本身还给 12 内距（见 `cryptoDashboard.css` 的 `.mk-dash-expectation`），左边那份**不许再给一遍**——
 * 用户 2026-11 反馈「图在卡片里两边有好多空」，就是 52 在容器与图里各出现了一次。
 */
export const EXPECTATION_PLOT_INSET = Object.freeze({ left: L, right: RM })
export const T0 = 16
export const B = 34
/** 面板与光标之间的距离：横向留出的这段空隙，才是「不遮住那一点」的保证。 */
const TIP_OFFSET = 10
/** 窄档：只画下一场那条，图例改成图上一行小字（界面设计 2026-12-10 签字）。 */
export const EXPECTATION_NARROW_PX = 360
/** 圆点最小间距：密度超过它就并进前一个点，否则一串圆点糊成第二条线。 */
/**
 * **断点只认时间中断，不认箱空**（用户 2026-12-11「红条」）：箱宽 3px，十分钟一条读数，
 * 隔箱有值、隔箱空白，按箱空判断就把一条连续曲线切成一排竖条。
 *
 * 判据：相邻两个读数的时刻差超过 `GAP_MULTIPLE × 采集节拍` 才算断。节拍取自采集作业的
 * `intervalMs`（10 分钟，见 `policyPathRuntimePolicy.intervalMs`）；三倍节拍给一次排队的抖动留余量。
 * 箱此后只用于降采样（每箱取最后一条），不再决定断点。
 */
export const EXPECTATION_CADENCE_MS = 10 * 60_000
export const EXPECTATION_GAP_MULTIPLE = 3
const EXPECTATION_GAP_MS = EXPECTATION_CADENCE_MS * EXPECTATION_GAP_MULTIPLE

/** 关键点之间的最小间距：比这更近的两个点只留前一个。 */
export const EXPECTATION_DOT_MIN_GAP_PX = 24


export const EVENT_LABEL_MAX_WIDTH = 160

export function estimateEventLabelWidth(text: string): number {
  let width = 0
  for (const character of text) width += isWideCharacter(character) ? 9.5 : 5.2
  return width
}

export function fitEventLabel(text: string, maxWidth = EVENT_LABEL_MAX_WIDTH): string {
  if (estimateEventLabelWidth(text) <= maxWidth) return text
  const ellipsis = '…'
  const budget = maxWidth - estimateEventLabelWidth(ellipsis)
  let trimmed = ''
  let used = 0
  for (const character of text) {
    const next = isWideCharacter(character) ? 9.5 : 5.2
    if (used + next > budget) break
    trimmed += character
    used += next
  }
  return `${trimmed}${ellipsis}`
}

function isWideCharacter(character: string): boolean {
  const code = character.codePointAt(0) ?? 0
  // CJK 统一表意文字、假名、全角标点/字母数字都在这些区段里。
  return code >= 0x2e80
}

/** 一个事件标注：时刻、事件名（已本地化）、推动量（bp）、标注处曲线的高度（bp）。 */
/**
 * 分箱规则——**这是唯一一处定义，改图宽不会得到另一条曲线**：
 *
 * - 箱数 = `max(1, floor(绘图区像素宽 / 3))`，即每箱 3px。在 13 天半的窗口上，一箱约 2 小时；
 *   现有 1662 条观测（中位间隔 10 分钟）大约是每箱 10–11 条。
 * - 每箱取**箱内时刻最晚的一条**（as-of 语义：读者看到的是「那一刻市场的最新判断」），
 *   **不取平均**——平均会把盘中抖动抹成一条并不存在的平滑线。
 * - 箱内没有观测 → 留空（`null`），**不插值、不跨箱借用**。采集停过的地方必须看得出是停过。
 *
 * 返回的是每个箱的 bp 值，下标就是箱号；坐标由调用方按箱中心换算。
 */

export const EXPECTATION_BIN_PX = 3

export function binExpectationPoints(
  points: readonly ExpectationPoint[],
  plotWidth: number,
  /**
   * 共享时间轴（两条序列时必给）：两条线必须落在同一根轴上，各按各自的起止铺满宽度就错了。
   * 不给就是这一条序列自己的起止，与旧行为一致。
   */
  axis?: Readonly<{ fromMs: number; toMs: number }>
): readonly (number | null)[] {
  const width = Math.max(1, Math.floor(plotWidth))
  const count = Math.max(1, Math.floor(width / EXPECTATION_BIN_PX))
  const bins: (number | null)[] = Array.from({ length: count }, () => null)
  const first = points[0]
  const last = points[points.length - 1]
  if (!first || !last) return bins
  const fromMs = axis?.fromMs ?? Date.parse(first.at)
  const toMs = axis?.toMs ?? Date.parse(last.at)
  const spanMs = toMs - fromMs
  for (const point of points) {
    const at = Date.parse(point.at)
    if (!Number.isFinite(at) || !Number.isFinite(point.bp)) continue
    const fraction = spanMs > 0 ? (at - fromMs) / spanMs : 0.5
    const index = Math.min(count - 1, Math.max(0, Math.floor(fraction * count)))
    bins[index] = point.bp
  }
  return bins
}

/** 面板里的五档顺序：加息 25 / 加息 50+ / 不动 / 降息 25 / 降息 50+。 */

export function computeExpectationGeometry(input: Readonly<{
  points: readonly ExpectationPoint[]
  following?: Readonly<{ meetingDate: string; points: readonly ExpectationPoint[] }>
  meetingDates?: readonly string[]
  events: readonly ExpectationEvent[]
  height: number
  width: number
  timeZone: string
}>) {
  const { points, following, meetingDates, events, height, width, timeZone } = input
    // 原样画收到的宽度：**不许**在这里给自己一个地板宽度。给了，图就比容器宽，
    // 横向滚动条就是这么来的。容器窄到不可读是版式的事，不是 SVG 去撑开。
    const W = Math.max(1, Math.floor(width))
    const H = height
    const plotW = Math.max(0, W - L - RM)
    // 两条序列共用一根轴：横轴取两场的并集，纵轴也按两场一起定档，否则同一张图上两个刻度。
    const followingPoints = following?.points ?? []
    const axisPoints = followingPoints.length === 0 ? points : [...points, ...followingPoints]
    const times = axisPoints.map((point) => Date.parse(point.at)).filter((ms) => Number.isFinite(ms))
    const firstMs = times.length ? Math.min(...times) : Number.NaN
    const lastMs = times.length ? Math.max(...times) : Number.NaN
    const spanMs = Number.isFinite(firstMs) && Number.isFinite(lastMs) ? lastMs - firstMs : 0
    const xOfMs = (ms: number): number => spanMs > 0 ? L + ((ms - firstMs) / spanMs) * plotW : L + plotW / 2
    const domain = { fromMs: firstMs, toMs: lastMs }

    // The axis is scaled from **every** observation, not from the binned sample: resizing the drawer
    // must not change the vertical scale, or the same day would read differently at another width.
    const absoluteMax = axisPoints.reduce((most, point) => Math.max(most, Math.abs(point.bp)), 0)
    const min = axisPoints.reduce((least, point) => Math.min(least, point.bp), Number.POSITIVE_INFINITY)
    const positiveOnly = min >= 0
    /**
     * **刻度必须是整档**（用户 2026-12-10「怎么改成这个了」：图上出现 +23、+8）：以前从 min/max
     * 直接切四等分，25 的一半就是 12.5，舍入后印出 +23/+8 这种没有意义的刻度。
     * 现在按 5/10/15/20/25/50 里第一个「档数不超过 4」的步长取整，并且 **0 一定在轴上**。
     */
    const step = [5, 10, 15, 20, 25, 50, 100].find((candidate) => (absoluteMax * 1.15) / candidate <= 4) ?? 100
    const HI = Math.max(step, Math.ceil(absoluteMax / step) * step)
    const LO = positiveOnly ? 0 : -Math.max(step, Math.ceil(Math.abs(min) / step) * step)
    const Y = (value: number): number => T0 + ((HI - value) / (HI - LO)) * (H - T0 - B)

    const bins = binExpectationPoints(points, plotW, domain)
    // 箱号 → 该箱最后一条观测的下标。分箱只留了 bp，而面板要五档概率，所以这一遍必须做；
    // 规则与 `binExpectationPoints` 完全一致（同一个起止时刻、同一个箱数）。
    const binObservation: number[] = Array.from({ length: bins.length }, () => -1)
    for (let index = 0; index < points.length; index += 1) {
      const at = Date.parse(points[index]!.at)
      if (!Number.isFinite(at) || !Number.isFinite(points[index]!.bp)) continue
      const fraction = spanMs > 0 ? (at - firstMs) / spanMs : 0.5
      binObservation[Math.min(bins.length - 1, Math.max(0, Math.floor(fraction * bins.length)))] = index
    }

    const binWidth = plotW / bins.length
    const binX = (index: number): number => L + (index + 0.5) * binWidth
    // Consecutive non-empty bins form one segment; a gap breaks the line instead of bridging it.
    /**
     * 每个箱属于哪个「连续段」：按**读数之间的时间差**切，超过阈值就是一次真实中断。
     * `binWidth` 只是采样粒度，不参与这个判断。
     */
    const segmentStartsOf = (series: readonly ExpectationPoint[]): ReadonlySet<number> => {
      const starts = new Set<number>()
      let previousMs = Number.NaN
      for (const item of series) {
        const ms = Date.parse(item.at)
        if (!Number.isFinite(ms)) continue
        const fraction = spanMs > 0 ? (ms - firstMs) / spanMs : 0.5
        const index = Math.min(bins.length - 1, Math.max(0, Math.floor(fraction * bins.length)))
        if (Number.isFinite(previousMs) && ms - previousMs > EXPECTATION_GAP_MS) starts.add(index)
        previousMs = ms
      }
      return starts
    }
    /**
     * 一段 = 一串**有值的箱**，空箱直接跳过（那只是这一次没落在这 3px 里），
     * 只有 `starts`（时间差超阈值的那一箱）才真的断开。这样十分钟一条的连续读数连成一条线。
     */
    const segmentsOfBins = (values: readonly (number | null)[], starts: ReadonlySet<number>): number[][] => {
      const found: number[][] = []
      let run: number[] = []
      for (let index = 0; index < values.length; index += 1) {
        if (values[index] === null) continue
        if (starts.has(index) && run.length) {
          found.push(run)
          run = []
        }
        run.push(index)
      }
      if (run.length) found.push(run)
      return found
    }
    const currentStarts = segmentStartsOf(points)
    const segments: number[][] = segmentsOfBins(bins, currentStarts)

    const lineOf = (segment: readonly number[]): string => segment
      .map((index, position) => `${position === 0 ? 'M' : 'L'}${binX(index).toFixed(1)} ${Y(bins[index]!).toFixed(1)}`)
      .join(' ')
    const areaPathOf = (segment: readonly number[]): string => {
      const head = segment[0]!
      const tail = segment[segment.length - 1]!
      const body = segment.map((index) => `L${binX(index).toFixed(1)} ${Y(bins[index]!).toFixed(1)}`).join(' ')
      return `M${binX(head).toFixed(1)} ${Y(0).toFixed(1)} ${body} L${binX(tail).toFixed(1)} ${Y(0).toFixed(1)} Z`
    }

    // 下一场会议：同一根轴上的第二条线。**线型与点样式**是它与本场的唯一区别，不加第二种颜色。
    const followingBins = binExpectationPoints(followingPoints, plotW, domain)
    const followingSegments = segmentsOfBins(followingBins, segmentStartsOf(followingPoints))
    const lineOfFollowing = (segment: readonly number[]): string => segment
      .map((index, position) => `${position === 0 ? 'M' : 'L'}${binX(index).toFixed(1)} ${Y(followingBins[index]!).toFixed(1)}`)
      .join(' ')

    // ≥3 点才画线：两点连一根直线会被读成趋势，实际只是盘口刚开。
    const narrow = W < EXPECTATION_NARROW_PX
    const currentDrawn = !narrow && points.length >= 3
    const followingDrawn = followingPoints.length >= 3

    // 会议日竖线：落在轴内的才画——轴外画出来就是假刻度。
    const meetingMarks = (meetingDates ?? []).flatMap((date) => {
      const dayMs = Date.parse(`${date}T00:00:00.000Z`)
      // 按那一天的中点在轴上落位，不受读者时区影响。
      const mid = Number.isFinite(dayMs) ? dayMs + 12 * 3_600_000 : Number.NaN
      if (!Number.isFinite(mid) || !Number.isFinite(firstMs) || mid < firstMs || mid > lastMs) return []
      return [{ date, x: xOfMs(mid) }]
    })

    // 圆点：最小间距抽样，密到间距以下就并进前一个点。
    /**
     * **折线为主，只给关键点打点**（用户 2026-12-10「点太密，看不出是曲线」）：68 个十分钟点上
     * 每点一个圆点，读出来是一排等距的点而不是一条线。这里只标首、末与局部极值，且彼此至少隔 24px。
     */
    const dotsOf = (values: readonly (number | null)[]): readonly Readonly<{ x: number; y: number }>[] => {
      const present = values.flatMap((value, index) => (value === null ? [] : [{ index, value }]))
      if (present.length === 0) return []
      const key = new Set<number>([present[0]!.index, present[present.length - 1]!.index])
      for (let position = 1; position < present.length - 1; position += 1) {
        const before = present[position - 1]!.value
        const here = present[position]!.value
        const after = present[position + 1]!.value
        if ((here - before) * (after - here) < 0) key.add(present[position]!.index)
      }
      const dots: Array<Readonly<{ x: number; y: number }>> = []
      let lastX = Number.NEGATIVE_INFINITY
      for (const index of [...key].sort((left, right) => left - right)) {
        const x = binX(index)
        if (x - lastX < EXPECTATION_DOT_MIN_GAP_PX) continue
        dots.push({ x, y: Y(values[index]!) })
        lastX = x
      }
      // 末点一定要在：它是最新读数，被间距规则挤掉就少了一个锚。
      const tail = present[present.length - 1]!
      if (dots.at(-1)?.x !== binX(tail.index)) dots.push({ x: binX(tail.index), y: Y(tail.value) })
      return dots
    }

    const ticks: number[] = []
    for (let value = LO; value <= HI + 1e-9; value += step) ticks.push(Number(value.toFixed(6)))

    // Labels are placed right to left so the later ones keep their leader; 8px between labels, never
    // outside the plot. The same rule the prototype applies, with the measured width replaced by an
    // estimate (a 9.5px CJK glyph is about 5.2px wide on average at this size).
    let limit = W - RM
    const labels = [...events]
      .filter((event) => Number.isFinite(Date.parse(event.at)))
      .sort((left, right) => xOfMs(Date.parse(right.at)) - xOfMs(Date.parse(left.at)))
      .map((event) => {
        // 图上只放短名 + 推动量；完整标题不上图（正文不许长句）。
        const label = fitEventLabel(`${event.changeBp >= 0 ? '↑ +' : '↓ −'}${Math.abs(event.changeBp).toFixed(1)}bp ${event.label}`)
        const approxWidth = estimateEventLabelWidth(label)
        const x = Math.max(L, Math.min(xOfMs(Date.parse(event.at)) - approxWidth / 2, limit - approxWidth))
        limit = x - 8
        return { label, x }
      })

    const dates = axisDates(firstMs, lastMs, plotW, timeZone)
    return { W, H, plotW, xOfMs, Y, HI, LO, positiveOnly, bins, binObservation, binX, segments, lineOf, areaPathOf, ticks, labels, dates,
      narrow, currentDrawn, followingDrawn, followingSegments, lineOfFollowing, meetingMarks, currentDots: dotsOf(bins), followingDots: dotsOf(followingBins), hasFollowing: followingPoints.length > 0 }
}

export type ExpectationGeometry = ReturnType<typeof computeExpectationGeometry>

function axisDates(fromMs: number, toMs: number, plotWidth: number, timeZone: string): readonly Readonly<{ at: string; x: number; label: string; anchor: 'start' | 'middle' | 'end' }>[] {
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) return []
  const count = Math.max(2, Math.min(8, Math.floor(plotWidth / 96) + 1))
  const out: Array<{ at: string; x: number; label: string; anchor: 'start' | 'middle' | 'end' }> = []
  let previous = ''
  for (let index = 0; index < count; index += 1) {
    const fraction = index / (count - 1)
    const ms = fromMs + (toMs - fromMs) * fraction
    const at = new Date(ms).toISOString()
    // `formatShellDay` is the same wall-clock split the rest of the product uses; only the year is
    // dropped, because an axis spanning two weeks does not need it twice.
    const day = formatShellDay(at, timeZone)
    if (!day) continue
    const label = day.slice(5)
    if (label === previous) continue
    previous = label
    // 首尾两条贴住绘图区边线，用左/右对齐：居中会把首尾各切掉半个字（截图里那个「11-」）。
    const edge = index === 0 ? 'start' as const : index === count - 1 ? 'end' as const : 'middle' as const
    const x = edge === 'start' ? L : edge === 'end' ? L + plotWidth : L + fraction * plotWidth
    out.push({ at, x, label, anchor: edge })
  }
  /**
   * **至少两个标签**（用户 2026-12-10：横轴只有一个 `12-10`）：整段落在同一个自然日时，
   * 按日期去重会把标签全并成一个，轴就成了「一个日期 + 一条空线」。这一天里两个端点改用时刻，
   * 跨天的仍用 `MM-DD`——都比「只落一个」更诚实地说明了这段有多长。
   */
  if (out.length >= 2) return out
  const timeLabel = (ms: number): string => {
    const compact = formatShellCompactInstant(new Date(ms).toISOString(), { timeZone })
    // `MM-DD HH:mm`（后接时区）里取那一段时刻；取最后一段会拿到时区名。
    return compact.split(shellTimeFormatPolicy.dateTimeSeparator).find((part) => /^\d{1,2}:\d{2}$/.test(part)) ?? compact
  }
  // 首尾的日期不同就各自写日期；相同（同一天）就各写时刻。
  const head = formatShellDay(new Date(fromMs).toISOString(), timeZone) ?? ''
  const tail = formatShellDay(new Date(toMs).toISOString(), timeZone) ?? ''
  const sameDay = head !== '' && head === tail
  return [
    { at: new Date(fromMs).toISOString(), x: L, label: sameDay ? timeLabel(fromMs) : (head.slice(5) || timeLabel(fromMs)), anchor: 'start' as const },
    { at: new Date(toMs).toISOString(), x: L + plotWidth, label: sameDay ? timeLabel(toMs) : (tail.slice(5) || timeLabel(toMs)), anchor: 'end' as const }
  ]
}
