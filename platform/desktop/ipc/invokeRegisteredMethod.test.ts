import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  invokeRegisteredMethod,
  PRODUCT_SERVICE_METHOD_UNREGISTERED_CODE,
  ProductServiceBridgeUnavailableError,
  UnregisteredProductServiceMethodError
} from './invokeRegisteredMethod'
import { PRODUCT_IPC_UNAVAILABLE_CODE } from './productIpcRegistry'

type WindowScope = { window?: { platform?: { products?: { invoke?: ReturnType<typeof vi.fn> } } } }

describe('invokeRegisteredMethod', () => {
  const scope = globalThis as unknown as WindowScope
  let previousWindow: WindowScope['window']

  beforeEach(() => {
    previousWindow = scope.window
  })

  afterEach(() => {
    if (previousWindow === undefined) delete scope.window
    else scope.window = previousWindow
  })

  it('routes a registered method through window.platform.products.invoke with its owning product', async () => {
    const invoke = vi.fn().mockResolvedValue({ ok: true })
    scope.window = { platform: { products: { invoke } } }
    const payload = { asOf: '2026-12-19T00:00:00.000Z', asset: 'btc' }
    const routeTable = readFileSync(join(process.cwd(), 'products/generated/productServiceRoutes.ts'), 'utf8')
    const owner = /"intelligence\.queryLongShortRatio":\s*"([^"]+)"/u.exec(routeTable)?.[1]
    expect(owner).toBeTruthy()

    await expect(invokeRegisteredMethod('intelligence.queryLongShortRatio', payload)).resolves.toEqual({ ok: true })
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenCalledWith(owner, 'intelligence.queryLongShortRatio', payload)
  })

  it('throws a named error for an unregistered method without calling the bridge', async () => {
    const invoke = vi.fn().mockResolvedValue({})
    scope.window = { platform: { products: { invoke } } }

    await expect(invokeRegisteredMethod('intelligence.notRegistered')).rejects.toMatchObject({
      name: 'UnregisteredProductServiceMethodError',
      code: PRODUCT_SERVICE_METHOD_UNREGISTERED_CODE,
      method: 'intelligence.notRegistered'
    })
    await expect(invokeRegisteredMethod('toString')).rejects.toBeInstanceOf(UnregisteredProductServiceMethodError)
    expect(invoke).not.toHaveBeenCalled()
  })

  it('throws a named error when the platform bridge is unavailable', async () => {
    delete scope.window

    await expect(invokeRegisteredMethod('intelligence.queryLongShortRatio')).rejects.toBeInstanceOf(
      ProductServiceBridgeUnavailableError
    )
    await expect(invokeRegisteredMethod('intelligence.queryLongShortRatio')).rejects.toMatchObject({
      code: PRODUCT_IPC_UNAVAILABLE_CODE
    })
  })
})
