import {
  coversWindow,
  footprintDensityPolicy,
  footprintUnavailable,
  isFootprintBands,
  type FootprintAsset,
  type FootprintDensityResult,
  type FootprintPriceBand
} from '../../../contracts/footprintDensity'

/**
 * 0xRouter `futures/volume/footprint-history` → 足迹图契约。
 *
 * 源的实际形状（2026-12-07 实测，Binance BTCUSDT、`interval=1h`）：
 * `{ code, msg, data: [ [tsSeconds, [ [lowPrice, highPrice, buyBase, sellBase, buyUsd, sellUsd,
 *   buyUsd, sellUsd, buyCount, sellCount], … ] ], … ] }`
 * —— 外层 168 个元素（正好 7 天一小时），内层是**该小时**按 5 美元细档切好的成交。
 *
 * 三件事只在这里做一次：
 * 1. **把细档归到固定档宽**（`bandWidth`）。靠的是「档宽是源细档宽的整数倍」这条前提：
 *    BTC 300 / ETH 20 都是 5 的倍数，所以一档必然完整包含若干细档，按 `lowPrice` 归属不会切裂。
 *    前提不成立（余数非 0）就判读不到——切裂会让同一笔成交落进两条带，而图上按档宽画柱。
 * 2. **按契约取 base 币的量**（第 2、3 位），不取美元那两列：折美元会在采集那一刻把价格冻进去。
 * 3. **覆盖判据**用「真折进 DTO 的小时数」，不是「请求了几根」。
 */
const SOURCE_BIN_WIDTH_USD = 5

export type FootprintSourceEnvelope = Readonly<{ code?: unknown; msg?: unknown; data?: unknown }>

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 源的一行：`[tsSeconds, [[low, high, buyBase, sellBase, …], …]]`。 */
function readHours(payload: unknown): readonly Readonly<{ ms: number; bins: readonly (readonly number[])[] }>[] | undefined {
  if (!isRecord(payload)) return undefined
  const data = payload.data
  if (!Array.isArray(data) || data.length === 0) return undefined
  const hours: { ms: number; bins: readonly (readonly number[])[] }[] = []
  for (const entry of data) {
    if (!Array.isArray(entry) || entry.length < 2) return undefined
    const [ts, bins] = entry
    if (!Number.isSafeInteger(ts) || (ts as number) <= 0) return undefined
    if (!Array.isArray(bins)) return undefined
    for (const bin of bins) {
      if (!Array.isArray(bin) || bin.length < 4) return undefined
      if (!bin.slice(0, 4).every(value => typeof value === 'number' && Number.isFinite(value))) return undefined
    }
    hours.push({ ms: (ts as number) * 1_000, bins: bins as readonly (readonly number[])[] })
  }
  // 升序是源本身的不变式；倒序说明读出来的序列坏了，不能拿去聚合。
  for (let index = 1; index < hours.length; index += 1) {
    if (hours[index]!.ms <= hours[index - 1]!.ms) return undefined
  }
  return hours
}

/**
 * 按档宽聚合一个资产的 7 天足迹。
 *
 * 档的 `lowPrice` 用「档序号 × 档宽」算（锚在 0），不锚在本次最小值：
 * 锚在最小值的话，每刷新一次整个横轴就平移一次，读者以为价格在动。
 */
export function aggregateFootprintBands(
  bins: readonly (readonly number[])[],
  asset: FootprintAsset
): readonly FootprintPriceBand[] | undefined {
  const width = footprintDensityPolicy.bandWidth[asset]
  if (!Number.isSafeInteger(width) || width <= 0) return undefined
  if (width % SOURCE_BIN_WIDTH_USD !== 0) return undefined
  const totals = new Map<number, { buy: number; sell: number }>()
  for (const bin of bins) {
    const low = bin[0]!
    const buy = bin[2]!
    const sell = bin[3]!
    if (low < 0 || buy < 0 || sell < 0) return undefined
    const index = Math.floor(low / width)
    const entry = totals.get(index) ?? { buy: 0, sell: 0 }
    entry.buy += buy
    entry.sell += sell
    totals.set(index, entry)
  }
  const bands: FootprintPriceBand[] = []
  for (const index of [...totals.keys()].sort((left, right) => left - right)) {
    const entry = totals.get(index)!
    // 两边都是 0 的档不收：没成交的价位就是没有带。
    if (entry.buy + entry.sell <= 0) continue
    bands.push(Object.freeze({
      lowPrice: index * width,
      highPrice: index * width + width,
      buyVolume: entry.buy,
      sellVolume: entry.sell
    }))
  }
  return Object.freeze(bands)
}

/** 一个资产的一轮解析结果：档（可能为空＝这一窗口没有成交）、真正折进来的小时数、或读不到。 */
export type FootprintAssetOutcome =
  | Readonly<{ state: 'ok'; bars: number; bands: readonly FootprintPriceBand[] }>
  | Readonly<{ state: 'unavailable' }>

/** 解析一个资产的响应；覆盖不满、形状坏掉都算读不到。 */
export function parseFootprintAsset(payload: unknown, asset: FootprintAsset): FootprintAssetOutcome {
  const hours = readHours(payload)
  if (hours === undefined) return Object.freeze({ state: 'unavailable' as const })
  if (!coversWindow({
    bars: hours.length,
    barMs: footprintDensityPolicy.barMs,
    windowMs: footprintDensityPolicy.windowMs
  })) return Object.freeze({ state: 'unavailable' as const })
  const bands = aggregateFootprintBands(hours.flatMap(hour => hour.bins), asset)
  if (bands === undefined || !isFootprintBands(bands)) return Object.freeze({ state: 'unavailable' as const })
  return Object.freeze({ state: 'ok' as const, bars: hours.length, bands })
}

/**
 * 两个资产合成一次 DTO（端点按交易对取，所以两资产是两次请求，合并只在这里做）。
 *
 * 三态的顺序：任一路读不到 → `unavailable`（不能拿另一路边顶）；两路都确实没有成交 → `empty`；
 * 否则 `available`，其中一个资产的档可以是空数组（那一整个窗口它没有成交）。
 */
export function composeFootprintDensity(input: Readonly<{
  asOf: string
  btc: FootprintAssetOutcome
  eth: FootprintAssetOutcome
}>): FootprintDensityResult {
  if (input.btc.state !== 'ok' || input.eth.state !== 'ok') return footprintUnavailable()
  if (input.btc.bands.length === 0 && input.eth.bands.length === 0) {
    return Object.freeze({ state: 'empty' as const, asOf: input.asOf })
  }
  return Object.freeze({
    state: 'available' as const,
    asOf: input.asOf,
    windowMs: footprintDensityPolicy.windowMs,
    barMs: footprintDensityPolicy.barMs,
    // 两路覆盖都满；取较小值只为「说清真正盖了几根」。
    bars: Math.min(input.btc.bars, input.eth.bars),
    bands: Object.freeze({ btc: input.btc.bands, eth: input.eth.bands })
  })
}
