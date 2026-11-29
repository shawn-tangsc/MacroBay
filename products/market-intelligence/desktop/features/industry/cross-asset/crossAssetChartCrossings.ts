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
  grid: readonly number[]
  labels: readonly string[]
}>): readonly CrossAssetChartCrossing[] {
  const { crossings, curves, macroCurves, grid, labels } = input
  if (crossings === undefined || crossings.length === 0) return []
  const indexOf = new Map(grid.map((at, index) => [at, index]))
  const seriesOf = (id: CrossAssetChartLineId): Curve | undefined =>
    id === 'dxy' || id === 'gold' ? macroCurves?.[id] : curves[id]
  return crossings.flatMap(crossing => {
    const atMs = Date.parse(crossing.observedAt)
    const index = indexOf.get(atMs)
    if (index === undefined) return []
    const a = valueAt(seriesOf(crossing.a), atMs)
    const b = valueAt(seriesOf(crossing.b), atMs)
    if (a === null || b === null) return []
    return [{ label: labels[index]!, y: (a + b) / 2 }]
  })
}

/** 图下那句「最近一次：A 超过 B · 时刻」。与图例同一份记录（第一条就是最新那条）。 */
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
  return input.copy.crossingLatest
    .replace('{crossing}', crossing)
    .replace('{clock}', input.clockOf(first.observedAt))
}
