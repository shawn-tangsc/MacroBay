import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import type { createCrossAssetRuntime } from '@capabilities/market-watch'
import type { createCrossAssetSnapshotQuery } from '@capabilities/market-watch/browser'
import type { createCrossAssetSourceConfiguration } from '@capabilities/market-watch/browser'
import { crossAssetMethods, parseCrossAssetInput, parseCrossAssetSnapshot, parseCrossAssetCommandResult } from '@capabilities/market-watch/browser'

export type CrossAssetIpcDeps = Readonly<{
  runtime?: ReturnType<typeof createCrossAssetRuntime>
  query?: ReturnType<typeof createCrossAssetSnapshotQuery>
  configuration: ReturnType<typeof createCrossAssetSourceConfiguration>; now: () => number
}>

export type CrossAssetIpcHandler = (payload: unknown) => Promise<unknown>

/**
 * 按方法名拆出的逐方法 handler（§4.1.19 ① 的 `ipc` 声明要 `(payload) => unknown`）。
 * 校验失败/内部失败一律收成契约里的 `invalid-request` / `unavailable`，不把私有错误带出边界。
 */
export function createCrossAssetIpcHandlers(deps: CrossAssetIpcDeps): Readonly<Record<string, CrossAssetIpcHandler>> {
  const handlers: Record<string, CrossAssetIpcHandler> = {}
  for (const [key, method] of Object.entries(crossAssetMethods)) {
    handlers[method] = async payload => {
      try {
        const input = parseCrossAssetInput(method, payload, deps.now())
        if (!input) return { state: 'invalid-request' }
        if (key === 'getSourceConfiguration') return parseCrossAssetCommandResult(key, await deps.configuration.read(), deps.now()) ?? { state: 'unavailable' }
        if (!deps.runtime || !deps.query) return { state: 'unavailable' }
        let output: unknown
        if (key === 'query') {
          if (!('range' in input)) return { state: 'invalid-request' }
          return parseCrossAssetSnapshot(deps.query.query(input as { range: '1h' | '24h' | '7d'; asOf?: string })) ?? { state: 'unavailable' }
        }
        if (key === 'acquire') output = await deps.runtime.acquire()
        else if (key === 'testInterface') output = await deps.runtime.testInterface()
        else if (key === 'cancelInterfaceTest') output = await deps.runtime.cancelInterfaceTest()
        else {
          if (!('leaseId' in input) || typeof input.leaseId !== 'string') return { state: 'invalid-request' }
          if (key === 'renew') output = await deps.runtime.renew(input.leaseId)
          else if (key === 'release') output = await deps.runtime.release(input.leaseId)
          else output = await deps.runtime.refresh(input.leaseId)
        }
        return parseCrossAssetCommandResult(key, output, deps.now()) ?? { state: 'unavailable' }
      } catch { return { state: 'unavailable' } }
    }
  }
  return Object.freeze(handlers)
}

export function registerCrossAssetIpc(register: ProductIpcRegistrar, deps: CrossAssetIpcDeps & { productId: string }) {
  const handlers = createCrossAssetIpcHandlers(deps)
  for (const [method, handler] of Object.entries(handlers)) register(deps.productId, method, handler)
}
