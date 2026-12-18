import { PRODUCT_IPC_UNAVAILABLE_CODE } from './productIpcRegistry'
import { productServiceRoutes } from '@products/generated/productServiceRoutes'

/**
 * 渲染层按 method 调已登记的产品服务。
 *
 * 能力包不写产品 id：这里查生成的 `method → productId` 纯数据表，再走现有
 * `window.platform.products.invoke(productId, method, payload)`——不改 preload、不新增 IPC 通道。
 * 未登记的 method 抛具名错误，而不是退回某个默认产品，也不猜路由。
 */
export const PRODUCT_SERVICE_METHOD_UNREGISTERED_CODE = 'product-service-method-unregistered' as const

export class UnregisteredProductServiceMethodError extends Error {
  readonly code = PRODUCT_SERVICE_METHOD_UNREGISTERED_CODE

  constructor(readonly method: string) {
    super(`No product service route is registered for method "${method}".`)
    this.name = 'UnregisteredProductServiceMethodError'
  }
}

export class ProductServiceBridgeUnavailableError extends Error {
  readonly code = PRODUCT_IPC_UNAVAILABLE_CODE

  constructor() {
    super('window.platform.products.invoke is unavailable.')
    this.name = 'ProductServiceBridgeUnavailableError'
  }
}

type ProductInvoke = (productId: string, method: string, payload?: unknown) => Promise<unknown>

function resolveProductId(method: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(productServiceRoutes, method)
    ? (productServiceRoutes as Readonly<Record<string, string>>)[method]
    : undefined
}

function resolveInvoke(): ProductInvoke | undefined {
  const scope = globalThis as {
    window?: { platform?: { products?: { invoke?: ProductInvoke } } }
  }
  return scope.window?.platform?.products?.invoke
}

export async function invokeRegisteredMethod(method: string, payload?: unknown): Promise<unknown> {
  const productId = resolveProductId(method)
  if (productId === undefined) throw new UnregisteredProductServiceMethodError(method)
  const invoke = resolveInvoke()
  if (invoke === undefined) throw new ProductServiceBridgeUnavailableError()
  return invoke(productId, method, payload)
}
