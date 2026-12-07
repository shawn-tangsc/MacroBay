/**
 * 足迹图（成交密集带）：7 天内**每个价格档**的主动买 / 主动卖成交量。
 *
 * 三条形状上的决定：
 *
 * - **窗口与桶都进 DTO**，并带一条不变量 `bars × barMs ≥ windowMs`。7 天按 15 分钟是 672 根，
 *   照字面接就是「行头写 7 天、图上只有 3 天」——那种缩水不会报错，只会让读者少看四天。
 *   所以用 1 小时根（168 根刚好盖满 7 天），覆盖不满就判 `unavailable`，不许少盖还不说。
 * - **档在采集端按固定档宽切**（`bandWidth`），读侧**不许合并相邻档**：合并会把「最粗那条带」
 *   挪到旁边，而这一整张图读的就是那一条带。
 * - **量是 base 币、价格是报价币**，采集端不折美元：折美元会在采集那一刻把价格冻进去，
 *   之后没法复核；要美元由显示层用读者当下看到的价格换算。
 */
export const footprintDensityPolicy = Object.freeze({
  sourceId: '0xrouter-futures-footprint',
  endpointPath: '/cexdata/futures/volume/footprint-history',
  /** 图固定近 7 天：卡头的 7天/24小时 只管上面那两张老图。 */
  windowMs: 7 * 24 * 60 * 60 * 1_000,
  /** 一根 = 一小时。 */
  barMs: 60 * 60 * 1_000,
  /** 7 天 / 1 小时 = 168 根，正好盖满；再少就判读不到。 */
  bars: 168,
  /**
   * 每个资产的档宽（报价币）。采集端把源给的细档**按这个宽度归属**后求和，不跨档借用。
   * BTC 300 / ETH 20：7 天价差按 300 切约 70 档、按 20 切约 100 档，都在上限内。
   */
  bandWidth: Object.freeze({ btc: 300, eth: 20 }),
  /**
   * 档数上限**只做结构拒绝**：超了说明源给的价格区间异常（或档宽选小了），
   * 回 `unavailable` 并记原因，**不许在读时合并相邻档**来凑数。
   */
  maximumPriceBands: 120,
  maximumDtoBytes: 64 * 1024,
  /** 量的单位：base 币。价格是报价币（USDT）。 */
  quantityUnit: 'base' as const,
  /**
   * 被限流（http-429）。与 `unavailableFailureCode` 分开：一个是「现在别试，等一下」，
   * 一个是「这次读失败」。合成一个，界面就只能说干巴巴的「没读到」（2026-12-07 真机）。
   */
  rateLimitedFailureCode: 'futures-crowding-rate-limited' as const,
  unavailableFailureCode: 'footprint-density-query-unavailable' as const,
  canonicalUtcMillisPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
})

export type FootprintAsset = 'btc' | 'eth'

/**
 * 一个价格档：`[lowPrice, highPrice)` 内的主动买 / 主动卖量，单位 base 币。
 *
 * 两边都是 0 的档不收——没成交的价位就是没有带，补一条 0 出来只会让图多一根看不见的柱。
 */
export type FootprintPriceBand = Readonly<{
  lowPrice: number
  highPrice: number
  buyVolume: number
  sellVolume: number
}>

export type FootprintDensityResult =
  | Readonly<{
      state: 'available'
      asOf: string
      windowMs: number
      barMs: number
      bars: number
      bands: Readonly<Record<FootprintAsset, readonly FootprintPriceBand[]>>
    }>
  | Readonly<{ state: 'empty'; asOf: string }>
  | Readonly<{ state: 'unavailable'; failureCode: 'footprint-density-query-unavailable' | 'futures-crowding-rate-limited' }>

/**
 * 覆盖是否满——**只对「被求和成形状的」数据成立**（足迹图：每根的量折进价格档）。
 *
 * 缺一根就是量少算，最粗那条带会被搬走，所以这里只认乘法关系：桶数 × 桶宽 必须盖满窗口。
 * `bars` 是**采集端真正折进 DTO 的桶数**，不是「我们请求了多少」——后者恒等于 168，量它等于没量。
 *
 * **多空比不适用这一条**：它被逐点画出，缺口就是缺口、不污染别的点，所以那边按
 * 「首末跨度盖满窗口 + 连续缺口封顶」判（见 `contracts/longShortRatio.ts` 的 `coversRatioWindow`）。
 * 两个判据按「数据怎么被用」分岔是刻意的，不是写岔了（架构师 2026-12-07 追认）。
 */
export function coversWindow(input: Readonly<{ bars: number; barMs: number; windowMs: number }>): boolean {
  if (!Number.isSafeInteger(input.bars) || input.bars <= 0) return false
  if (!Number.isSafeInteger(input.barMs) || input.barMs <= 0) return false
  if (!Number.isSafeInteger(input.windowMs) || input.windowMs <= 0) return false
  return input.bars * input.barMs >= input.windowMs
}

export function isFootprintPriceBand(value: unknown): value is FootprintPriceBand {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const band = value as Record<string, unknown>
  const numbers = [band.lowPrice, band.highPrice, band.buyVolume, band.sellVolume]
  if (!numbers.every(entry => typeof entry === 'number' && Number.isFinite(entry))) return false
  const { lowPrice, highPrice, buyVolume, sellVolume } = band as FootprintPriceBand
  if (lowPrice < 0 || highPrice <= lowPrice) return false
  if (buyVolume < 0 || sellVolume < 0) return false
  return buyVolume + sellVolume > 0
}

/**
 * 一组档：升序、不重叠、每档自身合法、档数在上限内。
 *
 * 重叠这类错误必须 fail closed：图上按档宽画柱，重叠会让两根柱抢同一段价格，
 * 读者读出来的「最粗那条带」就是两档之和——一个不存在的价位。
 *
 * **空组是合法的**：该资产一整个窗口都没有成交时它就是空的——那是「确实没有」，
 * 与「读不到」不是一件事，所以这里不把空数组判成坏数据。
 */
export function isFootprintBands(
  value: unknown,
  maximumBands: number = footprintDensityPolicy.maximumPriceBands
): value is readonly FootprintPriceBand[] {
  if (!Array.isArray(value) || value.length > maximumBands) return false
  let previousHigh = Number.NEGATIVE_INFINITY
  for (const band of value) {
    if (!isFootprintPriceBand(band)) return false
    if (band.lowPrice < previousHigh) return false
    previousHigh = band.highPrice
  }
  return true
}

export function footprintUnavailable(): Extract<FootprintDensityResult, { state: 'unavailable' }> {
  return Object.freeze({ state: 'unavailable', failureCode: footprintDensityPolicy.unavailableFailureCode })
}
