import { INTELLIGENCE_PUBLIC_QUERY_METHODS } from '../../../contracts/intelligencePublicQueryMethods'
import type {
  CockpitExtraProps, CockpitExtraState, CockpitLiquidationHeatmap
} from '../../features/industry/cockpit/cockpitExtraData'

/**
 * 抽屉三块（爆仓历史柱 / 实时爆仓列表 / 巨鲸持仓）的渲染层读口（2026-12-09）。
 *
 * 与另外两个拥挤度读口同一个写法：**只认 exact-key 形状**，多一个键、少一个键、`asOf` 对不上
 * 一律退回 `unavailable`，渲染层永远不猜「大概是这份数」。三块各自一个三态，不合并。
 *
 * 数据在库里、零网络：服务侧 `intelligence.queryCockpitExtras({asOf, asset})` 直接读
 * `mi_liquidation_bucket` / `mi_liquidation_order_top` / `mi_whale_position_agg|_top`。
 */
type Invoke = (product: string, method: string, payload: unknown) => Promise<unknown>
type Wire = Record<string, unknown>

function invoke(): Invoke | undefined {
  const platform = (globalThis as { window?: { platform?: { products?: { invoke?: Invoke } } } }).window?.platform
  return platform?.products?.invoke
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isExact(value: unknown, keys: readonly string[]): boolean {
  if (!isRecord(value)) return false
  const actual = Object.keys(value).sort()
  const expected = [...keys].sort()
  return actual.length === expected.length && actual.every((key, index) => key === expected[index])
}

function isCanonicalInstant(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** 一个分段：三态之一，available 时带非空数组。 */
function readSegment<T>(
  raw: unknown,
  mapRow: (row: Wire) => T | undefined
): CockpitExtraState<readonly T[]> {
  if (!isRecord(raw)) return { state: 'unavailable', asOf: '', failureCode: 'cockpit-extras-shape' }
  const asOf = isCanonicalInstant(raw.asOf) ? raw.asOf : ''
  if (raw.state === 'unavailable') {
    return { state: 'unavailable', asOf, failureCode: typeof raw.failureCode === 'string' ? raw.failureCode : 'cockpit-extras-unavailable' }
  }
  if (raw.state === 'empty') return { state: 'empty', asOf }
  if (raw.state !== 'available' || !Array.isArray(raw.value)) {
    return { state: 'unavailable', asOf, failureCode: 'cockpit-extras-shape' }
  }
  const rows: T[] = []
  for (const row of raw.value) {
    if (!isRecord(row)) return { state: 'unavailable', asOf, failureCode: 'cockpit-extras-shape' }
    const mapped = mapRow(row)
    if (mapped === undefined) return { state: 'unavailable', asOf, failureCode: 'cockpit-extras-shape' }
    rows.push(mapped)
  }
  if (rows.length === 0) return { state: 'empty', asOf }
  return { state: 'available', value: Object.freeze(rows), asOf, stale: raw.stale === true }
}


/** 热力图：行＝价位档、列＝时间桶；`cells` 的行列必须与两个轴对齐，否则整段退回未接。 */
function readHeatmap(raw: unknown): CockpitExtraState<CockpitLiquidationHeatmap> {
  if (!isRecord(raw) || !isCanonicalInstant(raw.asOf)) {
    return { state: 'unavailable', asOf: '', failureCode: 'cockpit-extras-shape' }
  }
  const asOf = raw.asOf
  if (raw.state === 'unavailable') {
    return { state: 'unavailable', asOf, failureCode: typeof raw.failureCode === 'string' ? raw.failureCode : 'cockpit-extras-unavailable' }
  }
  if (raw.state === 'empty') return { state: 'empty', asOf }
  if (raw.state !== 'available' || !isRecord(raw.value)) {
    return { state: 'unavailable', asOf, failureCode: 'cockpit-extras-shape' }
  }
  const value = raw.value
  if (!isExact(value, ['priceBands', 'bucketAt', 'cells'])) {
    return { state: 'unavailable', asOf, failureCode: 'cockpit-extras-shape' }
  }
  if (!Array.isArray(value.priceBands) || !Array.isArray(value.bucketAt) || !Array.isArray(value.cells)) {
    return { state: 'unavailable', asOf, failureCode: 'cockpit-extras-shape' }
  }
  const bands: { lowPrice: number; highPrice: number }[] = []
  for (const band of value.priceBands) {
    if (!isRecord(band) || !isExact(band, ['lowPrice', 'highPrice'])
      || !finite(band.lowPrice) || !finite(band.highPrice)) {
      return { state: 'unavailable', asOf, failureCode: 'cockpit-extras-shape' }
    }
    bands.push({ lowPrice: band.lowPrice, highPrice: band.highPrice })
  }
  const buckets: string[] = []
  for (const bucket of value.bucketAt) {
    if (!isCanonicalInstant(bucket)) return { state: 'unavailable', asOf, failureCode: 'cockpit-extras-shape' }
    buckets.push(bucket)
  }
  if (value.cells.length !== bands.length) return { state: 'unavailable', asOf, failureCode: 'cockpit-extras-shape' }
  const cells: number[][] = []
  for (const row of value.cells) {
    if (!Array.isArray(row) || row.length !== buckets.length || !row.every(finite)) {
      return { state: 'unavailable', asOf, failureCode: 'cockpit-extras-shape' }
    }
    cells.push([...row] as number[])
  }
  if (bands.length === 0 || buckets.length === 0) return { state: 'empty', asOf }
  return {
    state: 'available',
    asOf,
    stale: raw.stale === true,
    value: { priceBands: Object.freeze(bands), bucketAt: Object.freeze(buckets), cells: Object.freeze(cells) }
  }
}

export const cockpitExtrasUnavailable: CockpitExtraProps = Object.freeze({
  asOf: '',
  liquidationBars: { state: 'unavailable' as const, asOf: '', failureCode: 'cockpit-extras-query-unavailable' },
  liquidationOrders: { state: 'unavailable' as const, asOf: '', failureCode: 'cockpit-extras-query-unavailable' },
  whale: Object.freeze({
    scope: 'hyperliquid-only' as const,
    bands: { state: 'unavailable' as const, asOf: '', failureCode: 'cockpit-extras-query-unavailable' },
    top: { state: 'unavailable' as const, asOf: '', failureCode: 'cockpit-extras-query-unavailable' }
  })
})

export async function queryCockpitExtras(
  input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>
): Promise<CockpitExtraProps> {
  if (!isCanonicalInstant(input.asOf)) return cockpitExtrasUnavailable
  try {
    const call = invoke()
    if (call === undefined) return cockpitExtrasUnavailable
    const raw = await call('market-intelligence', INTELLIGENCE_PUBLIC_QUERY_METHODS.queryCockpitExtras, input)
    if (!isRecord(raw)) return cockpitExtrasUnavailable
    // `liquidationHeatmap` 是后加的一块（2026-12-09）：可以还没来，来了就必须形状对。
    // 它缺失只让**这一段**写未接，不许把前三块一起拖黑。
    const heatmapRaw = raw.liquidationHeatmap
    if (!isExact(raw, heatmapRaw === undefined
      ? ['asset', 'asOf', 'liquidationBars', 'liquidationOrders', 'whale']
      : ['asset', 'asOf', 'liquidationBars', 'liquidationOrders', 'whale', 'liquidationHeatmap'])) {
      return cockpitExtrasUnavailable
    }
    if (raw.asset !== input.asset || raw.asOf !== input.asOf) return cockpitExtrasUnavailable
    if (!isRecord(raw.whale) || raw.whale.scope !== 'hyperliquid-only') return cockpitExtrasUnavailable
    if (!isExact(raw.whale, ['scope', 'bands', 'top'])) return cockpitExtrasUnavailable

    return Object.freeze({
      asOf: input.asOf,
      liquidationBars: readSegment(raw.liquidationBars, (row) =>
        isExact(row, ['bucketAt', 'longUsd', 'shortUsd']) && isCanonicalInstant(row.bucketAt)
          && finite(row.longUsd) && finite(row.shortUsd)
          ? { bucketAt: row.bucketAt, longUsd: row.longUsd, shortUsd: row.shortUsd }
          : undefined),
      liquidationOrders: readSegment(raw.liquidationOrders, (row) =>
        isExact(row, ['createdAt', 'side', 'price', 'qtyBase', 'volUsd', 'cexname'])
          && isCanonicalInstant(row.createdAt) && (row.side === 'long' || row.side === 'short')
          && finite(row.price) && finite(row.qtyBase) && finite(row.volUsd) && typeof row.cexname === 'string'
          ? {
              createdAt: row.createdAt, side: row.side as 'long' | 'short', price: row.price,
              qtyBase: row.qtyBase, volUsd: row.volUsd, cexname: row.cexname
            }
          : undefined),
      whale: Object.freeze({
        scope: 'hyperliquid-only' as const,
        bands: readSegment(raw.whale.bands, (row) =>
          isExact(row, ['direction', 'priceBandLow', 'positions', 'sizeBase', 'positionUsd', 'marginUsd'])
            && (row.direction === 'long' || row.direction === 'short')
            && finite(row.priceBandLow) && finite(row.positions) && finite(row.sizeBase)
            && finite(row.positionUsd) && finite(row.marginUsd)
            ? {
                direction: row.direction as 'long' | 'short', priceBandLow: row.priceBandLow, positions: row.positions,
                sizeBase: row.sizeBase, positionUsd: row.positionUsd, marginUsd: row.marginUsd
              }
            : undefined),
        top: readSegment(raw.whale.top, (row) =>
          isExact(row, ['userId', 'direction', 'entryPrice', 'leverage', 'liquidationPrice', 'sizeBase', 'positionUsd'])
            && typeof row.userId === 'string' && (row.direction === 'long' || row.direction === 'short')
            && finite(row.entryPrice) && finite(row.leverage) && finite(row.liquidationPrice)
            && finite(row.sizeBase) && finite(row.positionUsd)
            ? {
                userId: row.userId, direction: row.direction as 'long' | 'short', entryPrice: row.entryPrice,
                leverage: row.leverage, liquidationPrice: row.liquidationPrice,
                sizeBase: row.sizeBase, positionUsd: row.positionUsd
              }
            : undefined)
      }),
      ...(heatmapRaw === undefined ? {} : { liquidationHeatmap: readHeatmap(heatmapRaw) })
    })
  } catch {
    return cockpitExtrasUnavailable
  }
}

export const intelligenceCockpitExtrasClient = Object.freeze({ queryCockpitExtras })
