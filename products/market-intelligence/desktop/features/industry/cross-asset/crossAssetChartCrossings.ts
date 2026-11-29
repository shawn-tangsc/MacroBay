import type { CrossAssetId, CrossAssetMacroProxyId, CrossAssetSnapshot } from '../../../../contracts/crossAssetObservationContracts'
import type { CrossAssetChartCrossing } from './crossAssetReturnChartOptions'

/**
 * 图上那枚「相对强弱换人」菱形：算坐标与句子，不碰 React、不碰 DOM。
 *
 * 抽出来有两个理由：一是图表组件已经顶到 500 行上限（再长就要拆），二是这两件事都是纯函数——
 * 坐标用**正在画的序列**算，句子用图例同名的腿算，各一条用例就能钉住，不必去读渲染结果。
 */

export type CrossAssetChartLineId = CrossAssetId | CrossAssetMacroProxyId

type Curve = readonly Readonly<{ at: string; returnPercent: number | null }>[]

/** 一条线在这一格的值；那条线没有这一格就是 `null`（断线，不是 0）。 */
function valueAt(series: Curve | undefined, atMs: number): number | null {
  const point = series?.find(entry => Date.parse(entry.at) === atMs)
  return point === undefined ? null : point.returnPercent
}

/**
 * 每一枚记录落在横轴哪一格、y 取哪。
 *
 * x 是那一拍对应的刻度文案（与 `xAxis.data` 同一个字符串）；y 取两条线在该格的**均值**——翻的本质是
 * 两者相等，均值正好落在交点附近，不偏向任何一条。任一条在那个格没有值就不画：不挪高度、不补点。
 */
export function crossingMarksOf(input: Readonly<{
  crossings: CrossAssetSnapshot['relativeStrengthCrossings']
  curves: CrossAssetSnapshot['curves']
  macroCurves?: CrossAssetSnapshot['macroCurves']
  /** 这一刻画着的线。菱形挂在第一条可见线上，所以一对里任一腿被关掉就不画（见下）。 */
  visible: readonly CrossAssetChartLineId[]
  grid: readonly number[]
  labels: readonly string[]
}>): readonly CrossAssetChartCrossing[] {
  const { crossings, curves, macroCurves, visible, grid, labels } = input
  if (crossings === undefined || crossings.length === 0) return []
  const indexOf = new Map(grid.map((at, index) => [at, index]))
  /**
   * 那一对的两条腿都还画着，才轮到这枚菱形。
   *
   * 菱形只挂在**第一条可见线**上（一枚 = 一次换人，不是五枚），所以关掉一条腿时它会被画到另一条
   * 腿上——「BTC↔ETH 换了人」就变成贴在 BTC 线上的一句「BTC 自己发生了什么」。图例里关掉一条线，
   * 那条线与它的读数一起消失，菱形跟着消失才是同一句话。
   */
  const shown = new Set(visible)
  const seriesOf = (id: CrossAssetChartLineId): Curve | undefined =>
    id === 'dxy' || id === 'gold' ? macroCurves?.[id] : curves[id]
  return crossings.flatMap(crossing => {
    if (!shown.has(crossing.a) || !shown.has(crossing.b)) return []
    const atMs = Date.parse(crossing.observedAt)
    const index = indexOf.get(atMs)
    if (index === undefined) return []
    const a = valueAt(seriesOf(crossing.a), atMs)
    const b = valueAt(seriesOf(crossing.b), atMs)
    if (a === null || b === null) return []
    return [{ label: labels[index]!, y: (a + b) / 2 }]
  })
}

/**
 * ⓘ 那一行的**参数**：两个名字 + 这一条记录自己的时刻。
 *
 * 时刻由调用方给的 `clockOf` 填（与图下那句同一个格式器、同一精度）——这里不拼日期、不猜格式。
 * 传的是**每条记录自己的** `observedAt`：拿第一条的时刻填满所有行，越往下越错。
 */
export function crossingHintParams(input: Readonly<{
  crossings: CrossAssetSnapshot['relativeStrengthCrossings']
  nameOf: (id: CrossAssetChartLineId) => string
  clockOf: (instant: string) => string
}>): readonly Readonly<{ current: string; previous: string; clock: string }>[] {
  return crossingHintRows(input.crossings).map(row => Object.freeze({
    current: input.nameOf(row.currentAhead),
    previous: input.nameOf(row.previousAhead),
    clock: input.clockOf(row.observedAt)
  }))
}

/**
 * 图下那句「最近一次：A 超过 B · 时刻」。与图例同一份记录（第一条就是最新那条）。
 *
 * 时刻填进**那一行本身**（`crossingName` 带 `{clock}`），外面只套「最近一次：」——ⓘ 里逐行列的是
 * 同一句话，两处于是不会各写一半。时刻精度由调用方的 `clockOf` 决定（两处都是分钟）。
 */
export function latestCrossingSentence(input: Readonly<{
  crossings: CrossAssetSnapshot['relativeStrengthCrossings']
  copy: Readonly<{ crossingLatest: string; crossingName: string }>
  nameOf: (id: CrossAssetChartLineId) => string
  clockOf: (instant: string) => string
}>): string | undefined {
  const first = input.crossings?.[0]
  if (first === undefined) return undefined
  const crossing = input.copy.crossingName
    .replace('{current}', input.nameOf(first.currentAhead))
    .replace('{previous}', input.nameOf(first.previousAhead))
    .replace('{clock}', input.clockOf(first.observedAt))
  return input.copy.crossingLatest.replace('{crossing}', crossing)
}

/**
 * ⓘ 里那几行换人。
 *
 * 与图下那句读的是**同一份记录**，但「同源」不是结构保证、是一条会被钉住的行为：这里做两件事——
 * 把每条记录的「谁超过谁」按方向交出去（`currentAhead` 是现在领先的那条、`previousAhead` 是原来领先的），
 * 并把**观测时刻**一起带上。
 *
 * 时刻不是装饰：菱形不可聚焦、不挂悬停（界面设计 2026-11-30），键盘与读屏能定位「哪一拍换的人」
 * 只有这一个数；不带它，这几行就只能读成三段说明后面的又一句说明。
 */
export function crossingHintRows(
  crossings: CrossAssetSnapshot['relativeStrengthCrossings']
): readonly Readonly<{
  currentAhead: CrossAssetChartLineId
  previousAhead: CrossAssetChartLineId
  observedAt: string
}>[] {
  return Object.freeze((crossings ?? []).map(crossing => Object.freeze({
    currentAhead: crossing.currentAhead,
    previousAhead: crossing.previousAhead,
    observedAt: crossing.observedAt
  })))
}
