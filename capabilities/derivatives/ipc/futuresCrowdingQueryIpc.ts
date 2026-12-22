import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import { DERIVATIVES_PUBLIC_QUERY_METHODS } from '../contracts/publicQueryMethods'
import { isLongShortRatioSeries, longShortRatioPolicy } from '../contracts/longShortRatio'
import { isLiquidationMapLevels, liquidationMapReferencePolicy } from '../contracts/liquidationMapReference'
import { footprintDensityPolicy, isFootprintBands } from '../contracts/footprintDensity'

/**
 * 合约拥挤度三项的 IPC（2026-12-07）：多空比、清算地图、足迹图。
 *
 * 单独一支的理由只有体积：`registerIntelligencePublicQueryIpc.ts` 已到 500 行硬线。
 * 形状判据原样搬过来：输入只认 `{asOf, asset}` 两个键，结果再过一遍契约校验——
 * 形状不对回 `unavailable`，绝不把畸形数据透给渲染层。
 *
 * 产品或装配侧只提供最小结构读口；`productId` 由产品注册接线显式传入，
 * 能力包不认识产品名、也不 import 产品类型（T2 / G11 边界）。
 */
/**
 * 两条静默路径（2026-12-07 真机）：handler 的 `catch` 与形状校验不过都直接回 unavailable，
 * 和「真的读不到」在界面上完全一样，日志里也没有痕迹。各补一个 reasonCode：
 * `handler-error`（服务抛错）与 `shape-rejected`（回包形状不过）。
 */
export type FuturesCrowdingHandlerFailure = Readonly<{
  reasonCode: 'handler-error' | 'shape-rejected'
  endpoint: 'ratio' | 'footprint' | 'liquidation-map'
}>

export type FuturesCrowdingQueryService = Readonly<{
  queryLongShortRatio: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<unknown>
  queryLiquidationMapReference: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<unknown>
  queryFootprintDensity: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<unknown>
}>

export function registerFuturesCrowdingQueryIpc(
  productId: string,
  register: ProductIpcRegistrar,
  queryService: () => FuturesCrowdingQueryService,
  /** 失败只记原因码与端点，不记入参、不记凭据。 */
  onFailure?: (failure: FuturesCrowdingHandlerFailure) => void
): void {
  /* 合约拥挤度三项（2026-12-07）：只进图，不进六问快照。输入只认 {asOf, asset}，
     形状不对就回 unavailable——「读不到」与「确实没有」不合并。 */
  register(productId, DERIVATIVES_PUBLIC_QUERY_METHODS.queryLongShortRatio, async (payload) => {
    try {
      const input = asAsOfAssetInput(payload)
      if (!input) return { state: 'unavailable' as const, failureCode: 'long-short-ratio-query-unavailable' as const }
      const value = await queryService().queryLongShortRatio(input)
      if (isLongShortRatioResult(value, input.asOf, input.asset)) return value
      onFailure?.({ reasonCode: 'shape-rejected', endpoint: 'ratio' })
      return { state: 'unavailable' as const, failureCode: 'long-short-ratio-query-unavailable' as const }
    } catch {
      onFailure?.({ reasonCode: 'handler-error', endpoint: 'ratio' })
      return { state: 'unavailable' as const, failureCode: 'long-short-ratio-query-unavailable' as const }
    }
  })

  register(productId, DERIVATIVES_PUBLIC_QUERY_METHODS.queryLiquidationMapReference, async (payload) => {
    try {
      const input = asAsOfAssetInput(payload)
      if (!input) return { state: 'unavailable' as const, failureCode: 'liquidation-map-reference-query-unavailable' as const }
      const value = await queryService().queryLiquidationMapReference(input)
      if (isLiquidationMapReferenceResult(value, input.asOf)) return value
      onFailure?.({ reasonCode: 'shape-rejected', endpoint: 'liquidation-map' })
      return { state: 'unavailable' as const, failureCode: 'liquidation-map-reference-query-unavailable' as const }
    } catch {
      onFailure?.({ reasonCode: 'handler-error', endpoint: 'liquidation-map' })
      return { state: 'unavailable' as const, failureCode: 'liquidation-map-reference-query-unavailable' as const }
    }
  })

  register(productId, DERIVATIVES_PUBLIC_QUERY_METHODS.queryFootprintDensity, async (payload) => {
    try {
      const input = asAsOfAssetInput(payload)
      if (!input) return { state: 'unavailable' as const, failureCode: 'footprint-density-query-unavailable' as const }
      const value = await queryService().queryFootprintDensity(input)
      if (isFootprintDensityResult(value, input.asOf)) return value
      onFailure?.({ reasonCode: 'shape-rejected', endpoint: 'footprint' })
      return { state: 'unavailable' as const, failureCode: 'footprint-density-query-unavailable' as const }
    } catch {
      onFailure?.({ reasonCode: 'handler-error', endpoint: 'footprint' })
      return { state: 'unavailable' as const, failureCode: 'footprint-density-query-unavailable' as const }
    }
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
  if (result.state === 'unavailable') {
    return result.failureCode === longShortRatioPolicy.unavailableFailureCode
      || result.failureCode === longShortRatioPolicy.rateLimitedFailureCode
  }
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
  if (result.state === 'unavailable') {
    return result.failureCode === liquidationMapReferencePolicy.unavailableFailureCode
      || result.failureCode === liquidationMapReferencePolicy.rateLimitedFailureCode
  }
  if (result.state !== 'available' || result.asOf !== asOf) return false
  return result.notionalUnit === 'usd' && result.estimated === true && isLiquidationMapLevels(result.levels)
}

function isFootprintDensityResult(value: unknown, asOf: string): boolean {
  if (value === null || typeof value !== 'object') return false
  const result = value as Record<string, unknown>
  if (result.state === 'empty') return result.asOf === asOf
  if (result.state === 'unavailable') {
    return result.failureCode === footprintDensityPolicy.unavailableFailureCode
      || result.failureCode === footprintDensityPolicy.rateLimitedFailureCode
  }
  if (result.state !== 'available' || result.asOf !== asOf) return false
  const bands = result.bands
  if (bands === null || typeof bands !== 'object') return false
  const pair = bands as Record<string, unknown>
  return isFootprintBands(pair.btc) && isFootprintBands(pair.eth)
}
