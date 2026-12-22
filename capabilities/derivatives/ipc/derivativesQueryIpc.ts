import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import type { DerivativesQueryReadServices } from '../public-query/derivativesReadPorts'
import { registerCockpitExtrasQueryIpc, registerCockpitQueryIpc } from './cockpitQueryIpc'
import { registerFundingRateHistoryQueryIpc, registerOpenInterestHistoryQueryIpc } from './fundingQueryIpc'
import { registerFuturesCrowdingQueryIpc } from './futuresCrowdingQueryIpc'

/**
 * derivatives 的全部公开查询 IPC 注册（§4.1.19 ④ / manifest `ipc`）。
 *
 * `configureDerivativesRuntime(ports)` 收到统一端口里的 `productId` 与 `ports.ipc.register` 后
 * 调这里一次；handler 的读口延迟取（`services()` 每次请求取当前绑定），所以产品装配先绑
 * `configureDerivativesReadPorts` 还是先 configure 运行时不敏感。未绑读口时各 handler 回显式
 * `unavailable`，不编数、不把读不到写成空。
 */
export function registerDerivativesQueryIpc(
  productId: string,
  register: ProductIpcRegistrar,
  services: () => DerivativesQueryReadServices,
  log?: CapabilityRuntimePorts['log']
): void {
  registerFundingRateHistoryQueryIpc(productId, register, () => services().funding)
  registerOpenInterestHistoryQueryIpc(productId, register, () => services().funding)
  registerCockpitExtrasQueryIpc(productId, register, () => services().queryCockpitExtras)
  registerCockpitQueryIpc(productId, register, () => services().queryCockpitReadings, (failure) => {
    log?.('warn', 'MI_COCKPIT_READ_FAILED', { ...failure })
  })
  registerFuturesCrowdingQueryIpc(
    productId,
    register,
    () => {
      const current = services()
      return {
        queryLongShortRatio: current.queryLongShortRatio,
        queryLiquidationMapReference: current.queryLiquidationMapReference,
        queryFootprintDensity: current.queryFootprintDensity
      }
    },
    (failure) => {
      log?.('warn', 'MI_FUTURES_CROWDING_READ_FAILED', { ...failure })
    }
  )
}
