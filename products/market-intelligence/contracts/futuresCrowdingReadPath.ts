import type { FootprintDensityResult } from './footprintDensity'
import type { LiquidationMapReferenceResult } from './liquidationMapReference'
import type { LongShortRatioResult } from './longShortRatio'
import type { FuturesCrowdingStore } from '../service/intelligence/store/futuresCrowdingStore'

/**
 * 库优先读路径的共用口径（2026-12-07 落库）。
 *
 * **新鲜度只有一个数**：界面、分析快照、读路径判「这份库还能不能用」都用它。
 * 各判一套的结果是：图上说两小时前的，快照说三小时前的，读者不知道信哪个。
 */
export const FUTURES_CROWDING_FRESHNESS_MS = 2 * 60 * 60 * 1_000

/** 现取的三个入口（0xRouter 那一侧）。 */
export type FuturesCrowdingReadSource = Readonly<{
  ratios: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<LongShortRatioResult>
  footprint: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<FootprintDensityResult>
  liquidationMap: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<LiquidationMapReferenceResult>
}>

/** 读路径需要的库能力（写入与三个读口）。 */
export type FuturesCrowdingStorageWrite = Pick<FuturesCrowdingStore,
  'readRatioSeries' | 'readFootprint' | 'readLiquidation' | 'upsertRatio' | 'upsertLiquidation'>
