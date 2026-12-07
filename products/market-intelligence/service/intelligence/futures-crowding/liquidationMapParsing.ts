import {
  isLiquidationMapLevels,
  liquidationMapReferencePolicy,
  liquidationMapReferenceUnavailable,
  type LiquidationMapLevel,
  type LiquidationMapReferenceResult
} from '../../../contracts/liquidationMapReference'

/**
 * 0xRouter `futures/liquidation/aggregated-map` → 清算地图参考层。
 *
 * 源的实际形状（2026-12-07 实测，Binance/OKX/Bybit 三项各一段）：
 * `{ code, msg, data: { lastPrice, rangeHigh, rangeLow, data: [
 *    { instrument: { symbol, createTime, instrumentId, CexName },
 *      liqMap_Lv2: { "<price>": [[price, notionalUsd, null, null]] } }, … ] } }`
 *
 * 只挑 `CexName === 'Binance'` 那一项：源的「聚合」不可信（实测多所入参与单所逐字相同），
 * 而两项合并会把同一价位算两遍。挑不到就判读不到，不退回「随便取第一项」。
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 一个交易所那一项的档位：价格 → 估算金额；`null` 位与非数字一律跳过，不补 0。 */
export function readLiquidationLevels(liqMap: unknown): readonly LiquidationMapLevel[] | undefined {
  if (!isRecord(liqMap)) return undefined
  const levels: LiquidationMapLevel[] = []
  for (const [priceKey, entries] of Object.entries(liqMap)) {
    const price = Number(priceKey)
    if (!Number.isFinite(price) || price <= 0) return undefined
    if (!Array.isArray(entries)) return undefined
    for (const entry of entries) {
      if (!Array.isArray(entry)) return undefined
      const notional = entry[1]
      if (typeof notional !== 'number' || !Number.isFinite(notional) || notional < 0) return undefined
      // 金额为 0 的档位没有估算可言：不造一条贴地的带。
      if (notional === 0) continue
      levels.push(Object.freeze({ price, notionalUsd: notional }))
    }
  }
  return Object.freeze(levels.sort((left, right) => left.price - right.price))
}

export function parseLiquidationMapReference(input: Readonly<{
  payload: unknown
  asset: 'btc' | 'eth'
  asOf: string
}>): LiquidationMapReferenceResult {
  if (!isRecord(input.payload)) return liquidationMapReferenceUnavailable()
  const data = input.payload.data
  if (!isRecord(data)) return liquidationMapReferenceUnavailable()
  const { lastPrice, rangeLow, rangeHigh } = data
  if (![lastPrice, rangeLow, rangeHigh].every(value => typeof value === 'number' && Number.isFinite(value))) {
    return liquidationMapReferenceUnavailable()
  }
  const items = data.data
  if (!Array.isArray(items) || items.length === 0) return liquidationMapReferenceUnavailable()
  const mine = items.find((item) => {
    if (!isRecord(item) || !isRecord(item.instrument)) return false
    return item.instrument.CexName === liquidationMapReferencePolicy.cexName
  })
  if (mine === undefined) return liquidationMapReferenceUnavailable()
  const levels = readLiquidationLevels((mine as Record<string, unknown>).liqMap_Lv2)
  if (levels === undefined || !isLiquidationMapLevels(levels)) return liquidationMapReferenceUnavailable()
  if (levels.length === 0) return Object.freeze({ state: 'empty' as const, asOf: input.asOf })
  return Object.freeze({
    state: 'available' as const,
    asOf: input.asOf,
    asset: input.asset,
    lastPrice: lastPrice as number,
    rangeLow: rangeLow as number,
    rangeHigh: rangeHigh as number,
    notionalUnit: liquidationMapReferencePolicy.notionalUnit,
    estimated: liquidationMapReferencePolicy.estimated,
    levels
  })
}
