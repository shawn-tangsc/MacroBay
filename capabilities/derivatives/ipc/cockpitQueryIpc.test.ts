import { describe, expect, it } from 'vitest'

import { DERIVATIVES_PUBLIC_QUERY_METHODS } from '../contracts/publicQueryMethods'
import { registerCockpitExtrasQueryIpc, registerCockpitQueryIpc } from './cockpitQueryIpc'

const PRODUCT_ID = 'test-product'
const asOf = '2026-12-08T10:30:00.000Z'

function harness() {
  const handlers = new Map<string, (payload: unknown) => Promise<unknown>>()
  const registered: Array<{ productId: string; method: string }> = []
  const register = (productId: string, method: string, handler: (payload: unknown) => Promise<unknown>) => {
    registered.push({ productId, method })
    handlers.set(method, handler)
  }
  return { handlers, registered, register }
}

describe('驾驶舱 handler 的注册与形状', () => {
  it('registers both methods under the explicit product id', () => {
    const { register, registered } = harness()
    registerCockpitExtrasQueryIpc(PRODUCT_ID, register as never, () => async () => ({ state: 'empty' }))
    registerCockpitQueryIpc(PRODUCT_ID, register as never, () => async () => ({ state: 'empty' }))
    expect(registered).toEqual([
      { productId: PRODUCT_ID, method: DERIVATIVES_PUBLIC_QUERY_METHODS.queryCockpitExtras },
      { productId: PRODUCT_ID, method: DERIVATIVES_PUBLIC_QUERY_METHODS.queryCockpitReadings }
    ])
  })

  it('keeps an extra payload key as a shape rejection and reports the failure', async () => {
    const { handlers, register } = harness()
    const failures: Array<{ reasonCode: string; endpoint: string }> = []
    registerCockpitQueryIpc(PRODUCT_ID, register as never, () => async () => ({ state: 'empty' }), (failure) => failures.push(failure))
    const handler = handlers.get(DERIVATIVES_PUBLIC_QUERY_METHODS.queryCockpitReadings)!
    await expect(handler({ asOf, asset: 'btc', extra: 1 })).resolves.toEqual({
      state: 'unavailable', failureCode: 'cockpit-readings-query-unavailable'
    })
    expect(failures).toEqual([{ reasonCode: 'unavailable', endpoint: 'cockpit' }])
  })
})
