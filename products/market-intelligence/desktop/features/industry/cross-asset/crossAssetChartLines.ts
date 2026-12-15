import type { CrossAssetId, CrossAssetMacroProxyId, CrossAssetSnapshot } from '../../../../contracts/crossAssetObservationContracts'
import { crossAssetContractPolicy } from '../../../../contracts/crossAssetObservationContracts'

/**
 * 图上能画的线：闭集、行→线的过滤、以及「哪条线这一段没有可比数据」。
 *
 * 从 `CrossAssetReturnChart.tsx` 抽出来（那个文件顶到 500 行硬线，抽离而不是抬基线）：
 * 这里全是纯函数与常量，没有 React、没有 ECharts。
 *
 * 行 id 与线 id 在这五条上同名，是刻意的：一格关掉，那一行与那条线一起消失。
 */

/** 五条图线的闭集**只有契约一份**：service 的 `sharpMoveLegs` 与这里都从 `crossAssetContractPolicy.chartLines` 派生。 */
export const crossAssetChartLines = crossAssetContractPolicy.chartLines

export type CrossAssetChartLineId = (typeof crossAssetChartLines)[number]

/** 一张图上的一条线：币种三腿或美元/黄金两条参照。 */
export type LineId = CrossAssetId | CrossAssetMacroProxyId

/** 币种三腿在主快照里，美元/黄金两条参照在宏观快照里。 */
export const isCryptoLine = (line: LineId): line is CrossAssetId =>
  line === 'index' || line === 'btc' || line === 'eth'

/** A line's points on the window grid: the crypto legs from their own curves, the dollar and gold from the macro ones. */
export function pointsOfLine(
  curves: CrossAssetSnapshot['curves'], macroCurves: CrossAssetSnapshot['macroCurves'], line: LineId
): readonly { at: string; returnPercent: number | null }[] {
  return isCryptoLine(line) ? curves[line as CrossAssetId] ?? [] : macroCurves?.[line as CrossAssetMacroProxyId] ?? []
}

/** 按「哪些行被关掉」给出去掉哪些线；行 id 与线 id 同名，映射只此一处。 */
export function chartLinesHiddenBy(hiddenRows: readonly string[]): readonly CrossAssetChartLineId[] {
  return crossAssetChartLines.filter((line) => hiddenRows.includes(line))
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
