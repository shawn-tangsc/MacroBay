import type { FootprintDensityResult } from './footprintDensity'
import type { LiquidationMapReferenceResult } from './liquidationMapReference'
import type { LongShortRatioResult } from './longShortRatio'
import type { FuturesCrowdingStore } from '../service/intelligence/store/futuresCrowdingStore'

/**
 * 采集节奏与新新鲜度（2026-12-07 用户：「额度就别浪费」）。
 *
 * 三类数据变化速度不同，采集节奏与新鲜度**都按类型分开**，并且**两两对齐**：
 * 阈值若短于采集间隔，库里刚写的数据两小时就被判过期，界面又去现取——省采集反而多花额度。
 *
 * | 类型 | 变化速度 | 采集 | 新鲜度 |
 * |---|---|---|---|
 * | 多空比 | 1 小时一个点 | 1 小时 | 2 小时（两个桶，与末点判据一致） |
 * | 足迹图 | 滚动 7 天快照，每小时只新增 1/168 | 4 小时 | 4 小时 |
 * | 清算地图 | 同滚动快照 | 4 小时 | 4 小时 |
 *
 * 平均请求：`6×1 + 2×(1/4) + 2×(1/4) ≈ 7 次/小时`（最坏一轮 10 次只在三种都到点时发生）。
 */
export const FUTURES_CROWDING_CADENCE_MS = Object.freeze({
  ratio: 60 * 60 * 1_000,
  footprint: 4 * 60 * 60 * 1_000,
  liquidation: 4 * 60 * 60 * 1_000
})

export const FUTURES_CROWDING_FRESHNESS_MS = Object.freeze({
  ratio: 2 * 60 * 60 * 1_000,
  footprint: 4 * 60 * 60 * 1_000,
  liquidation: 4 * 60 * 60 * 1_000
})

/** 现取的三个入口（0xRouter 那一侧）。 */
export type FuturesCrowdingReadSource = Readonly<{
  ratios: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<LongShortRatioResult>
  footprint: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<FootprintDensityResult>
  liquidationMap: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<LiquidationMapReferenceResult>
}>

/** 读路径需要的库能力（写入与三个读口）。 */
export type FuturesCrowdingStorageWrite = Pick<FuturesCrowdingStore,
  'readRatioSeries' | 'readFootprint' | 'readLiquidation' | 'upsertRatio' | 'upsertLiquidation'>
