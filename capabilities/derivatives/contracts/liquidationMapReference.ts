/**
 * 清算地图参考层：只取**聚合口径里 Binance 那一项**的 7 天档位与金额。
 *
 * 三条边界，写在契约里免得实现方越用越信：
 * - **这是模型估算**，不是交易所强平数据；图上必须标「估算」。原「永久不进分析快照」
 *   已被用户同意的方向文档 d77c73e（2026-12-24，X4）作废：强平带估算按估算 caveat 进分析快照；
 * - 源里的「聚合」值不可信（实测 `Binance,Bybit,OKX` 与 Binance 单所逐字相同），
 *   所以这里只按 `CexName` 挑出一项，不做多所合并；
 * - **单位跟着源走**：金额是美元就标 `usd`，采集端**不换算**——换算会在采集那一刻把价格冻进去。
 */
export const liquidationMapReferencePolicy = Object.freeze({
  sourceId: '0xrouter-futures-liquidation-map',
  endpointPath: '/cexdata/futures/liquidation/aggregated-map',
  /** 图上固定近 7 天（与足迹图同一个窗口）。 */
  range: '7d' as const,
  /** 只取这一个交易所那一项；聚合值不可信。 */
  cexName: 'Binance' as const,
  /** 档位上限只做结构拒绝：超了说明源给的价格区间异常。 */
  maximumLevels: 400,
  maximumDtoBytes: 48 * 1024,
  /** 金额单位：源给美元，采集端不折算。 */
  notionalUnit: 'usd' as const,
  /** 这一层是估算，界面必须标出来。 */
  estimated: true as const,
  /**
   * 被限流（http-429）。与 `unavailableFailureCode` 分开：一个是「现在别试，等一下」，
   * 一个是「这次读失败」。合成一个，界面就只能说干巴巴的「没读到」（2026-12-07 真机）。
   */
  rateLimitedFailureCode: 'futures-crowding-rate-limited' as const,
  unavailableFailureCode: 'liquidation-map-reference-query-unavailable' as const,
  canonicalUtcMillisPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
})

/** 一个价格档位的估算清算金额。 */
export type LiquidationMapLevel = Readonly<{ price: number; notionalUsd: number }>

export type LiquidationMapReferenceResult =
  | Readonly<{
      state: 'available'
      asOf: string
      asset: 'btc' | 'eth'
      /** 源给的现价，图上的现价线用它，不用自己另取一条。 */
      lastPrice: number
      rangeLow: number
      rangeHigh: number
      notionalUnit: 'usd'
      estimated: true
      /** 升序，按价格；没有估算的价位不补 0。 */
      levels: readonly LiquidationMapLevel[]
    }>
  | Readonly<{ state: 'empty'; asOf: string }>
  | Readonly<{ state: 'unavailable'; failureCode: 'liquidation-map-reference-query-unavailable' | 'futures-crowding-rate-limited' }>

export function isLiquidationMapLevel(value: unknown): value is LiquidationMapLevel {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const level = value as Record<string, unknown>
  if (typeof level.price !== 'number' || !Number.isFinite(level.price) || level.price <= 0) return false
  return typeof level.notionalUsd === 'number' && Number.isFinite(level.notionalUsd) && level.notionalUsd >= 0
}

/** 一组档位：升序、不重复、上限内、每档合法。 */
export function isLiquidationMapLevels(
  value: unknown,
  maximumLevels: number = liquidationMapReferencePolicy.maximumLevels
): value is readonly LiquidationMapLevel[] {
  if (!Array.isArray(value) || value.length > maximumLevels) return false
  let previous = Number.NEGATIVE_INFINITY
  for (const level of value) {
    if (!isLiquidationMapLevel(level)) return false
    if (level.price <= previous) return false
    previous = level.price
  }
  return true
}

/** 金额必须是美元：没有单位标注就不许入库（图上标「估算」还需要带自己的单位）。 */
export function isUsdNotionalUnit(value: unknown): value is 'usd' {
  return value === 'usd'
}

export function liquidationMapReferenceUnavailable(): Extract<LiquidationMapReferenceResult, { state: 'unavailable' }> {
  return Object.freeze({
    state: 'unavailable',
    failureCode: liquidationMapReferencePolicy.unavailableFailureCode
  })
}
