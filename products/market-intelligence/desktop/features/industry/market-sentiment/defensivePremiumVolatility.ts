import type { FearGreedSeriesPoint, VixCardSection } from '../../../../contracts/intelligenceQueryContracts'

/**
 * 恐惧贪婪图上叠 VIX 的**归一化模型**（用户 2026-12-13 拍定：单轴、同一窗口起点 = 100）。
 *
 * 三件事只在这里算，图与文案都读它：
 * - **窗口**：跟卡上那张图同一段（恐惧贪婪的点就是窗口本身，起点由数据给，不写死 30 / 7）。
 * - **基点**：窗口里「恐惧贪婪与 VIX 都有值」的最早一天；两条线各自除以那天的值 ×100。
 * - **轴范围**：两条归一序列的 min / max 各向外取整到 `VOLATILITY_AXIS_STEP` 的整数倍。
 *
 * VIX 周末与假日没有行：那些天 `vix` 是 `null`，图上直接连过空点，不补前一日、不插值。
 */

/** 轴范围外扩的步长：20 的整数倍，下限 0 —— 归一化后 100 是「起点」，轴从 0 起没有信息。 */
export const VOLATILITY_AXIS_STEP = 20

export type VolatilityLegend = Readonly<{
  /** 基点那天的 VIX 原值。 */
  from: number
  /** 最新一天的 VIX 原值。 */
  to: number
  /** 相对基点的涨跌幅（%），一位小数。 */
  changePercent: number
  /** 最新一天（图例里的「截至」）。 */
  asOf: string
  baseDay: string
}>

export type VolatilityOverlay = Readonly<{
  /** 窗口内的每一天，旧的在前（横轴顺序）。 */
  days: readonly string[]
  /** 恐惧贪婪的归一值（起点 = 100），与 `days` 一一对应；源读数不可用的那天是 `null`。 */
  fearGreed: readonly (number | null)[]
  /** VIX 的归一值（起点 = 100）；没有那天是 `null`。 */
  vix: readonly (number | null)[]
  axisMin: number
  axisMax: number
  legend: VolatilityLegend
}>

/** 一条线的归一化：除以起点值 ×100；起点必须是正数，否则这一天不能当基点。 */
function normalized(values: readonly (number | null)[], base: number): (number | null)[] {
  return values.map(value => value === null ? null : Math.round((value / base) * 1000) / 10)
}

/**
 * 生成叠线所需的一切；返回 `undefined` 就是「整块不画」——VIX 没数据、读不到、
 * 或窗口里凑不出两条线的最少点数。调用方据此不画第二条线、不画图例、不画卡底那句。
 */
export function buildVolatilityOverlay(input: Readonly<{
  fearGreed: readonly FearGreedSeriesPoint[]
  vix: VixCardSection
}>): VolatilityOverlay | undefined {
  if (input.vix.state !== 'available') return undefined
  const vixByDay = new Map<string, number>()
  for (const point of input.vix.readings) {
    if (Number.isFinite(point.value)) vixByDay.set(point.day, point.value)
  }
  // 恐惧贪婪的点是新的在前；窗口顺序反过来才是横轴顺序。
  const days = [...input.fearGreed].sort((left, right) => (left.day < right.day ? -1 : left.day > right.day ? 1 : 0))
  if (days.length < 2) return undefined

  const fearGreedRaw = days.map(point => (Number.isFinite(point.score) ? point.score : null))
  const vixRaw = days.map(point => vixByDay.get(point.day) ?? null)

  // 基点＝窗口里两条线都有值的最早一天；两条线都从这一天起算，才是同一把尺子。
  const baseIndex = fearGreedRaw.findIndex((score, index) => score !== null && score > 0 && vixRaw[index] !== null && (vixRaw[index] ?? 0) > 0)
  if (baseIndex === -1) return undefined
  const baseFearGreed = fearGreedRaw[baseIndex] as number
  const baseVix = vixRaw[baseIndex] as number
  if (days.length - baseIndex < 2) return undefined

  const fearGreed = normalized(fearGreedRaw.slice(baseIndex), baseFearGreed)
  const vix = normalized(vixRaw.slice(baseIndex), baseVix)
  const flattened = [...fearGreed, ...vix].filter((value): value is number => value !== null)
  if (flattened.length === 0) return undefined
  const axisMin = Math.floor(Math.min(...flattened) / VOLATILITY_AXIS_STEP) * VOLATILITY_AXIS_STEP
  const axisMax = Math.ceil(Math.max(...flattened) / VOLATILITY_AXIS_STEP) * VOLATILITY_AXIS_STEP
  const axisSpan = axisMax - axisMin < VOLATILITY_AXIS_STEP ? VOLATILITY_AXIS_STEP : axisMax - axisMin

  const lastVixIndex = vix.map((value, index) => value === null ? -1 : index).filter(index => index >= 0).at(-1)
  if (lastVixIndex === undefined) return undefined
  const latestVixDay = days[baseIndex + lastVixIndex]!.day
  const latestVixValue = vixRaw[baseIndex + lastVixIndex] as number

  return Object.freeze({
    days: days.slice(baseIndex).map(point => point.day),
    fearGreed,
    vix,
    axisMin,
    axisMax: axisMin + axisSpan,
    legend: Object.freeze({
      from: baseVix,
      to: latestVixValue,
      changePercent: Math.round(((latestVixValue / baseVix) - 1) * 1000) / 10,
      asOf: latestVixDay,
      baseDay: days[baseIndex]!.day
    })
  })
}
