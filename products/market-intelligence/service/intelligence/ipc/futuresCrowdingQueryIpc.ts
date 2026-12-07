import { INTELLIGENCE_PUBLIC_QUERY_METHODS } from '../../../contracts/intelligencePublicQueryMethods'
import { isLongShortRatioSeries } from '../../../contracts/longShortRatio'
import { isLiquidationMapLevels } from '../../../contracts/liquidationMapReference'
import { isFootprintBands } from '../../../contracts/footprintDensity'
import type { MarketIntelligencePublicQueryService } from '../public-query/publicQueryService'
import { PRODUCT_ID } from './registerIntelligencePublicQueryIpc'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

/**
 * 合约拥挤度三项的 IPC（2026-12-07）：多空比、清算地图、足迹图。
 *
 * 单独一支的理由只有体积：`registerIntelligencePublicQueryIpc.ts` 已到 500 行硬线。
 * 形状判据原样搬过来：输入只认 `{asOf, asset}` 两个键，结果再过一遍契约校验——
 * 形状不对回 `unavailable`，绝不把畸形数据透给渲染层。
 */
export function registerFuturesCrowdingQueryIpc(
  register: ProductIpcRegistrar,
  publicQueryService: () => Pick<MarketIntelligencePublicQueryService,
    'queryLongShortRatio' | 'queryLiquidationMapReference' | 'queryFootprintDensity'>
): void {
  /* 合约拥挤度三项（2026-12-07）：只进图，不进六问快照。输入只认 {asOf, asset}，
     形状不对就回 unavailable——「读不到」与「确实没有」不合并。 */
  register(PRODUCT_ID, INTELLIGENCE_PUBLIC_QUERY_METHODS.queryLongShortRatio, async (payload) => {
    try {
      const input = asAsOfAssetInput(payload)
      if (!input) return { state: 'unavailable' as const, failureCode: 'long-short-ratio-query-unavailable' as const }
      const value = await publicQueryService().queryLongShortRatio(input)
      return isLongShortRatioResult(value, input.asOf, input.asset)
        ? value
        : { state: 'unavailable' as const, failureCode: 'long-short-ratio-query-unavailable' as const }
    } catch { return { state: 'unavailable' as const, failureCode: 'long-short-ratio-query-unavailable' as const } }
  })

  register(PRODUCT_ID, INTELLIGENCE_PUBLIC_QUERY_METHODS.queryLiquidationMapReference, async (payload) => {
    try {
      const input = asAsOfAssetInput(payload)
      if (!input) return { state: 'unavailable' as const, failureCode: 'liquidation-map-reference-query-unavailable' as const }
      const value = await publicQueryService().queryLiquidationMapReference(input)
      return isLiquidationMapReferenceResult(value, input.asOf)
        ? value
        : { state: 'unavailable' as const, failureCode: 'liquidation-map-reference-query-unavailable' as const }
    } catch { return { state: 'unavailable' as const, failureCode: 'liquidation-map-reference-query-unavailable' as const } }
  })

  register(PRODUCT_ID, INTELLIGENCE_PUBLIC_QUERY_METHODS.queryFootprintDensity, async (payload) => {
    try {
      const input = asAsOfAssetInput(payload)
      if (!input) return { state: 'unavailable' as const, failureCode: 'footprint-density-query-unavailable' as const }
      const value = await publicQueryService().queryFootprintDensity(input)
      return isFootprintDensityResult(value, input.asOf)
        ? value
        : { state: 'unavailable' as const, failureCode: 'footprint-density-query-unavailable' as const }
    } catch { return { state: 'unavailable' as const, failureCode: 'footprint-density-query-unavailable' as const } }
  })
}

/** 只认 `{ asOf, asset }` 两个键：多一个少一个都当形状错。 */
function asAsOfAssetInput(payload: unknown): Readonly<{ asOf: string; asset: 'btc' | 'eth' }> | undefined {
  if (payload === null || typeof payload !== 'object') return undefined
  const keys = Object.keys(payload as Record<string, unknown>).sort()
  if (keys.length !== 2 || keys[0] !== 'asOf' || keys[1] !== 'asset') return undefined
  const record = payload as Record<string, unknown>
  if (typeof record.asOf !== 'string' || new Date(record.asOf).toISOString() !== record.asOf) return undefined
  if (record.asset !== 'btc' && record.asset !== 'eth') return undefined
  return { asOf: record.asOf, asset: record.asset }
}

function isLongShortRatioResult(value: unknown, asOf: string, asset: 'btc' | 'eth'): boolean {
  if (value === null || typeof value !== 'object') return false
  const result = value as Record<string, unknown>
  if (result.state === 'empty') return result.asOf === asOf
  if (result.state === 'unavailable') return result.failureCode === 'long-short-ratio-query-unavailable'
  if (result.state !== 'available' || result.asOf !== asOf || result.asset !== asset) return false
  const points = result.points
  if (points === null || typeof points !== 'object') return false
  const series = points as Record<string, unknown>
  return ['topPositions', 'topAccounts', 'allAccounts'].every((key) => isLongShortRatioSeries(series[key]))
}

function isLiquidationMapReferenceResult(value: unknown, asOf: string): boolean {
  if (value === null || typeof value !== 'object') return false
  const result = value as Record<string, unknown>
  if (result.state === 'empty') return result.asOf === asOf
  if (result.state === 'unavailable') return result.failureCode === 'liquidation-map-reference-query-unavailable'
  if (result.state !== 'available' || result.asOf !== asOf) return false
  return result.notionalUnit === 'usd' && result.estimated === true && isLiquidationMapLevels(result.levels)
}

function isFootprintDensityResult(value: unknown, asOf: string): boolean {
  if (value === null || typeof value !== 'object') return false
  const result = value as Record<string, unknown>
  if (result.state === 'empty') return result.asOf === asOf
  if (result.state === 'unavailable') return result.failureCode === 'footprint-density-query-unavailable'
  if (result.state !== 'available' || result.asOf !== asOf) return false
  const bands = result.bands
  if (bands === null || typeof bands !== 'object') return false
  const pair = bands as Record<string, unknown>
  return isFootprintBands(pair.btc) && isFootprintBands(pair.eth)
}
