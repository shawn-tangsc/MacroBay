import type { MacroMarketSnapshotReading } from '../../../../contracts/macro/macroMarketSnapshotContracts'
// 「偏旧」的阈值只认仓里那一处定义：另开一个数，两处迟早漂成两种说法（界面设计 2026-11-16）。
import { dashboardPositioningPresentationPolicy } from '../../../pages/intelligence/dashboardOpenInterestModel'

/**
 * 一条宏观读数是不是「偏旧」。
 *
 * 判定只在这里做：行上那句「偏旧 · 截至 …」与卡头警告灯的「旧数据算黄」读的是同一个答案。
 * 阈值也只认 `dashboardPositioningPresentationPolicy.staleAfterMs`，不在别处再写一个秒数。
 */
export function macroReadingStale(reading: MacroMarketSnapshotReading | undefined, asOfMs: number | undefined): boolean {
  return reading !== undefined && asOfMs !== undefined &&
    asOfMs - reading.atMs > dashboardPositioningPresentationPolicy.staleAfterMs
}
