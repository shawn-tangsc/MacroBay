import { FUTURES_CROWDING_FRESHNESS_MS } from '../contracts/futuresCrowdingReadPath'
import type { FuturesCrowdingSnapshotData } from '../contracts/futuresCrowdingFacts'
import type { FuturesCrowdingStore } from '../store/futuresCrowdingStore'

/**
 * 分析侧「只读库」的合约拥挤度快照（2026-12-07，从产品 `intelligenceModuleRuntimes` 迁入）。
 *
 * 与图用同一份库、同一个新鲜度常量，**不现取**：过期或空返回 empty/unavailable，由投影记 caveat；
 * 分析里临时补一份新数据会与界面抢 0xRouter 的额度，也违背「冻结」口径。
 */
export type FuturesCrowdingSnapshotStore = Pick<FuturesCrowdingStore, 'readRatioSeries' | 'readFootprint'>

/** 7 天窗口：与图上多空比序列同一窗口。 */
const RATIO_WINDOW_MS = 7 * 24 * 3_600_000

async function readSnapshot(
  store: FuturesCrowdingSnapshotStore,
  asOf: string
): Promise<FuturesCrowdingSnapshotData> {
  const [btc, eth, footBtc, footEth] = await Promise.all([
    store.readRatioSeries({ asset: 'btc', asOf, windowMs: RATIO_WINDOW_MS }),
    store.readRatioSeries({ asset: 'eth', asOf, windowMs: RATIO_WINDOW_MS }),
    store.readFootprint({ asset: 'btc', asOf, maxAgeMs: FUTURES_CROWDING_FRESHNESS_MS.footprint }),
    store.readFootprint({ asset: 'eth', asOf, maxAgeMs: FUTURES_CROWDING_FRESHNESS_MS.footprint })
  ])
  if (btc.state === 'unavailable' || eth.state === 'unavailable'
    || footBtc.state === 'unavailable' || footEth.state === 'unavailable') {
    return { state: 'unavailable' }
  }
  const latestOf = (value: typeof btc): { observedAt: string; topPositions: number; topAccounts: number; allAccounts: number } | undefined => {
    if (value.state !== 'available') return undefined
    const last = value.value.at(-1)
    return last === undefined ? undefined : {
      observedAt: new Date(last.bucketMs).toISOString(),
      topPositions: last.topPositions, topAccounts: last.topAccounts, allAccounts: last.allAccounts
    }
  }
  const densest = (value: typeof footBtc): { lowPrice: number; highPrice: number; sharePercent: number } | undefined => {
    if (value.state !== 'available' || value.value.bands.length === 0) return undefined
    const total = value.value.bands.reduce((sum, band) => sum + band.buyBase + band.sellBase, 0)
    if (!(total > 0)) return undefined
    const top = value.value.bands.reduce((best, band) => (band.buyBase + band.sellBase > best.buyBase + best.sellBase ? band : best))
    return {
      lowPrice: top.lowPrice, highPrice: top.highPrice,
      sharePercent: ((top.buyBase + top.sellBase) / total) * 100
    }
  }
  const ratios = {
    ...(latestOf(btc) === undefined ? {} : { btc: latestOf(btc)! }),
    ...(latestOf(eth) === undefined ? {} : { eth: latestOf(eth)! })
  }
  const footprint = {
    ...(densest(footBtc) === undefined ? {} : { btc: densest(footBtc)! }),
    ...(densest(footEth) === undefined ? {} : { eth: densest(footEth)! })
  }
  if (Object.keys(ratios).length === 0 && Object.keys(footprint).length === 0) return { state: 'empty' }
  return {
    state: 'available',
    ...(Object.keys(ratios).length === 0 ? {} : { ratios }),
    ...(Object.keys(footprint).length === 0 ? {} : { footprint })
  }
}

/** 直接读一份快照（产品公共查询服务与装配处都经这个公开读口）。 */
export async function queryFuturesCrowdingSnapshotAsync(input: Readonly<{
  store: FuturesCrowdingSnapshotStore
  asOf: string
}>): Promise<FuturesCrowdingSnapshotData> {
  return readSnapshot(input.store, input.asOf)
}

/** 库缺失时返回 `undefined`（与产品原先的「没配就没有这条读口」一致）。 */
export function createFuturesCrowdingSnapshotQuery(
  store: FuturesCrowdingSnapshotStore | undefined
): ((input: Readonly<{ asOf: string }>) => Promise<FuturesCrowdingSnapshotData>) | undefined {
  if (store === undefined) return undefined
  return (input) => readSnapshot(store, input.asOf)
}
