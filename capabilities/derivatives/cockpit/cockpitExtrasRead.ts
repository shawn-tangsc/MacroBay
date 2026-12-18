import type { CockpitStore } from '../store/cockpitStore'

/**
 * 抽屉三块的数据读取（2026-12-09，数据层）：**全部读库、零网络**。
 *
 * 三块的数据由既有 4 小时采集轮写入同一个 sqlite（`perpetual-positioning.sqlite`），
 * 这里只做「按 asOf 取最近一段 + 翻成渲染层要的形状」，不计算任何派生结论：
 * - ① `mi_liquidation_bucket` → 最近 48 个整点桶，long/short 美元分开；
 * - ② `mi_liquidation_order_top` → 最新一批强平单（采集时已按 ≥10 万美元、每桶 Top 20 筛过）；
 * - ③ `mi_whale_position_agg` / `_top` → 最新桶的档位与 Top（scope 固定 hyperliquid-only）。
 *
 * 三态逐块独立，不合并：库里没有 → `empty`；库打不开或缺列 → `unavailable` + 原因码。
 */
export type CockpitExtraSegment<T> =
  | Readonly<{ state: 'available'; value: T; asOf: string; stale: boolean }>
  | Readonly<{ state: 'empty'; asOf: string }>
  | Readonly<{ state: 'unavailable'; asOf: string; failureCode: string }>

export type CockpitExtrasPayload = Readonly<{
  asset: 'btc' | 'eth'
  asOf: string
  liquidationBars: CockpitExtraSegment<readonly Readonly<{ bucketAt: string; longUsd: number; shortUsd: number }>[]>
  liquidationOrders: CockpitExtraSegment<readonly Readonly<{
    createdAt: string; side: 'long' | 'short'; price: number; qtyBase: number; volUsd: number; cexname: string
  }>[]>
  liquidationHeatmap?: CockpitExtraSegment<Readonly<{
    priceBands: readonly Readonly<{ lowPrice: number; highPrice: number }>[]
    bucketAt: readonly string[]
    cells: readonly (readonly number[])[]
  }>>
  whale: Readonly<{
    scope: 'hyperliquid-only'
    bands: CockpitExtraSegment<readonly Readonly<{
      direction: 'long' | 'short'; priceBandLow: number; positions: number
      sizeBase: number; positionUsd: number; marginUsd: number
    }>[]>
    top: CockpitExtraSegment<readonly Readonly<{
      userId: string; direction: 'long' | 'short'; entryPrice: number; leverage: number
      liquidationPrice: number; sizeBase: number; positionUsd: number
    }>[]>
  }>
}>

const HOUR_MS = 60 * 60 * 1_000
const BARS = 48
const ORDERS = 100
const FRESHNESS_MS = 8 * HOUR_MS

type StoreRead<T> = Readonly<{ state: 'available'; value: T } | { state: 'empty' } | { state: 'unavailable' }>

function segment<T>(input: Readonly<{
  asOf: string
  read: StoreRead<T>
  pick: (value: T) => readonly unknown[]
  failureCode: string
}>): CockpitExtraSegment<T> {
  if (input.read.state === 'unavailable') {
    return { state: 'unavailable', asOf: input.asOf, failureCode: input.failureCode }
  }
  if (input.read.state === 'empty' || input.pick(input.read.value).length === 0) {
    return { state: 'empty', asOf: input.asOf }
  }
  return { state: 'available', value: input.read.value, asOf: input.asOf, stale: false }
}

export async function readCockpitExtras(
  request: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>,
  store: Pick<CockpitStore,
    'readLiquidationBuckets' | 'readLiquidationOrderTop' | 'readWhaleAgg' | 'readWhaleTop'>
    & Partial<Pick<CockpitStore, 'readLiquidationLevels'>>
): Promise<CockpitExtrasPayload> {
  const windowMs = BARS * HOUR_MS
  const [buckets, orders, bands, top] = await Promise.all([
    store.readLiquidationBuckets({ asset: request.asset, asOf: request.asOf, windowMs }),
    store.readLiquidationOrderTop({ asset: request.asset, asOf: request.asOf, windowMs }),
    store.readWhaleAgg({ asset: request.asset, asOf: request.asOf, windowMs: FRESHNESS_MS }),
    store.readWhaleTop({ asset: request.asset, asOf: request.asOf, windowMs: FRESHNESS_MS })
  ])

  const bars = buckets.state === 'available'
    ? buckets.value
      .slice(-BARS)
      .map((bucket) => ({
        bucketAt: new Date(bucket.bucketMs).toISOString(),
        longUsd: bucket.longUsd,
        shortUsd: bucket.shortUsd
      }))
    : []

  const orderRows = orders.state === 'available'
    ? [...orders.value]
      .sort((left, right) => right.createdAtMs - left.createdAtMs)
      .slice(0, ORDERS)
      .map((order) => ({
        createdAt: new Date(order.createdAtMs).toISOString(),
        side: order.side, price: order.price, qtyBase: order.qtyBase,
        volUsd: order.volUsd, cexname: order.cexname
      }))
    : []

  const heatmap = await heatmapSegment(request, store)

  return Object.freeze({
    asset: request.asset,
    asOf: request.asOf,
    ...(heatmap === undefined ? {} : { liquidationHeatmap: heatmap }),
    liquidationBars: barsSegment(request.asOf, buckets.state, bars),
    liquidationOrders: ordersSegment(request.asOf, orders.state, orderRows),
    whale: Object.freeze({
      scope: 'hyperliquid-only' as const,
      bands: segment({ asOf: request.asOf, read: bands, pick: (value) => value, failureCode: 'cockpit-extras-unavailable' }),
      top: segment({ asOf: request.asOf, read: top, pick: (value) => value, failureCode: 'cockpit-extras-unavailable' })
    })
  })
}


/** 桶：先映射成渲染形状，再按库的读态定三态（映射后的空数组 ≠ 库里有数据）。 */
function barsSegment(
  asOf: string,
  state: 'available' | 'empty' | 'unavailable',
  bars: readonly Readonly<{ bucketAt: string; longUsd: number; shortUsd: number }>[]
): CockpitExtraSegment<readonly Readonly<{ bucketAt: string; longUsd: number; shortUsd: number }>[]> {
  if (state === 'unavailable') return { state: 'unavailable', asOf, failureCode: 'cockpit-extras-unavailable' }
  if (state === 'empty' || bars.length === 0) return { state: 'empty', asOf }
  return { state: 'available', value: bars, asOf, stale: false }
}

function ordersSegment(
  asOf: string,
  state: 'available' | 'empty' | 'unavailable',
  rows: readonly Readonly<{ createdAt: string; side: 'long' | 'short'; price: number; qtyBase: number; volUsd: number; cexname: string }>[]
): CockpitExtraSegment<readonly Readonly<{ createdAt: string; side: 'long' | 'short'; price: number; qtyBase: number; volUsd: number; cexname: string }>[]> {
  if (state === 'unavailable') return { state: 'unavailable', asOf, failureCode: 'cockpit-extras-unavailable' }
  if (state === 'empty' || rows.length === 0) return { state: 'empty', asOf }
  return { state: 'available', value: rows, asOf, stale: false }
}


/**
 * 清算热力图（第九段）：最近 12 个采集桶 × 固定 14 个价位档。
 *
 * - **价位档固定**：取所有桶里 price 的最小/最大值等分成 14 段，行数与 cells 严格对齐；
 * - **空桶整列 0**：某桶没有数据就整列 0，**不拿上一桶补**；
 * - `cells[row][col]`：行＝价位档（低→高），列＝时间桶（旧→新），值＝该格 `notional_usd` 之和（美元）。
 */
const HEATMAP_BUCKETS = 12
const HEATMAP_BANDS = 14

async function heatmapSegment(
  request: Readonly<{ asset: 'btc' | 'eth'; asOf: string }>,
  store: Partial<Pick<CockpitStore, 'readLiquidationLevels'>>
): Promise<CockpitExtrasPayload['liquidationHeatmap']> {
  if (store.readLiquidationLevels === undefined) return undefined
  const read = await store.readLiquidationLevels({ asset: request.asset, asOf: request.asOf, buckets: HEATMAP_BUCKETS })
  if (read.state === 'unavailable') {
    return { state: 'unavailable', asOf: request.asOf, failureCode: 'cockpit-extras-unavailable' }
  }
  if (read.state === 'empty') return { state: 'empty', asOf: request.asOf }

  const prices = read.value.flatMap((bucket) => bucket.levels.map((level) => level.price)).filter((price) => Number.isFinite(price) && price > 0)
  if (prices.length === 0) return { state: 'empty', asOf: request.asOf }
  const low = Math.min(...prices)
  const high = Math.max(...prices)
  if (!(high > low)) return { state: 'empty', asOf: request.asOf }
  const width = (high - low) / HEATMAP_BANDS
  const priceBands = Array.from({ length: HEATMAP_BANDS }, (_, index) => Object.freeze({
    lowPrice: low + index * width,
    highPrice: index === HEATMAP_BANDS - 1 ? high : low + (index + 1) * width
  }))
  const bucketAt = read.value.map((bucket) => new Date(bucket.bucketMs).toISOString())
  const cells = priceBands.map(() => bucketAt.map(() => 0))
  read.value.forEach((bucket, column) => {
    for (const level of bucket.levels) {
      if (!Number.isFinite(level.price) || !Number.isFinite(level.notionalUsd)) continue
      const row = Math.min(HEATMAP_BANDS - 1, Math.max(0, Math.floor((level.price - low) / width)))
      cells[row]![column] += level.notionalUsd
    }
  })
  return {
    state: 'available', asOf: request.asOf, stale: false,
    value: Object.freeze({
      priceBands: Object.freeze(priceBands),
      bucketAt: Object.freeze(bucketAt),
      cells: Object.freeze(cells.map((row) => Object.freeze(row)))
    })
  }
}
