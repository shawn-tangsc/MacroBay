import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import { DERIVATIVES_PUBLIC_QUERY_METHODS } from '../contracts/publicQueryMethods'

/**
 * 驾驶舱读数的 IPC 出口（2026-12-08）。
 *
 * 只认 `{asOf, asset}` 两个键；形状不对回 unavailable（与合约拥挤度三端点同一条写法）。
 * 读口本身已保证：库命中零请求、缺则现取、各段带 state/asOf/stale、asset 不符丢弃。
 * 失败只记原因码与端点，不记凭据、不记入参。
 *
 * `productId` 由产品注册接线显式传入：能力包不认识产品名（T2 / G11 边界）。
 */
/**
 * 抽屉三块（爆仓历史柱 / 实时爆仓列表 / 巨鲸）的出口：与读数同一个 registrar、同一个文件。
 * 单独成文件会让注册根多两行、直接顶破 500 行上限，所以并在这里。
 */
export function registerCockpitExtrasQueryIpc(
  productId: string,
  register: ProductIpcRegistrar,
  extras: () => ((input: { asOf: string; asset: 'btc' | 'eth' }) => Promise<unknown>) | undefined
): void {
  register(productId, DERIVATIVES_PUBLIC_QUERY_METHODS.queryCockpitExtras, async (payload: unknown) => {
    try {
      const input = asAssetAsOf(payload)
      const read = extras()
      if (input === undefined || read === undefined) {
        return { state: 'unavailable', failureCode: 'cockpit-extras-query-unavailable' }
      }
      return await read(input)
    } catch {
      return { state: 'unavailable', failureCode: 'cockpit-extras-query-unavailable' }
    }
  })
}

export function registerCockpitQueryIpc(
  productId: string,
  register: ProductIpcRegistrar,
  readings: () => ((input: { asOf: string; asset: 'btc' | 'eth' }) => Promise<unknown>) | undefined,
  onFailure?: (failure: Readonly<{ reasonCode: 'handler-error' | 'unavailable'; endpoint: 'cockpit' }>) => void
): void {
  register(productId, DERIVATIVES_PUBLIC_QUERY_METHODS.queryCockpitReadings, async (payload: unknown) => {
    try {
      const input = asAssetAsOf(payload)
      const read = readings()
      if (input === undefined || read === undefined) {
        onFailure?.({ reasonCode: 'unavailable', endpoint: 'cockpit' })
        return { state: 'unavailable', failureCode: 'cockpit-readings-query-unavailable' }
      }
      return await read(input)
    } catch {
      onFailure?.({ reasonCode: 'handler-error', endpoint: 'cockpit' })
      return { state: 'unavailable', failureCode: 'cockpit-readings-query-unavailable' }
    }
  })
}

/** 只认 `{ asOf, asset }`：多一个少一个都当形状错。 */
function asAssetAsOf(payload: unknown): Readonly<{ asOf: string; asset: 'btc' | 'eth' }> | undefined {
  if (payload === null || typeof payload !== 'object') return undefined
  const keys = Object.keys(payload as Record<string, unknown>).sort()
  if (keys.length !== 2 || keys[0] !== 'asOf' || keys[1] !== 'asset') return undefined
  const value = payload as { asOf?: unknown; asset?: unknown }
  if (typeof value.asOf !== 'string' || Number.isNaN(Date.parse(value.asOf))) return undefined
  if (value.asset !== 'btc' && value.asset !== 'eth') return undefined
  return { asOf: value.asOf, asset: value.asset }
}
