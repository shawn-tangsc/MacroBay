import { afterEach, describe, expect, it, vi } from 'vitest'

import { DERIVATIVES_PUBLIC_QUERY_METHODS } from '../contracts/publicQueryMethods'
import { configureDerivativesReadPorts, derivativesQueryReadServices } from '../public-query/derivativesReadPorts'
import { registerDerivativesQueryIpc } from './derivativesQueryIpc'

const AS_OF = '2026-12-21T00:00:00.000Z'
const PRODUCT_ID = 'test-product'

function harness() {
  const handlers = new Map<string, (payload: unknown) => Promise<unknown>>()
  const registered: Array<{ productId: string; method: string }> = []
  const register = (productId: string, method: string, handler: (payload: unknown) => Promise<unknown>) => {
    registered.push({ productId, method })
    handlers.set(method, handler)
  }
  return { handlers, registered, register }
}

afterEach(() => configureDerivativesReadPorts(undefined))

describe('derivatives 公开查询 IPC 注册', () => {
  it('7 条通道都按显式 productId 注册，方法集与 DERIVATIVES_PUBLIC_QUERY_METHODS 一致', () => {
    const { register, registered } = harness()
    registerDerivativesQueryIpc(PRODUCT_ID, register as never, derivativesQueryReadServices)
    expect(registered.every(entry => entry.productId === PRODUCT_ID)).toBe(true)
    expect(registered.map(entry => entry.method).sort())
      .toEqual(Object.values(DERIVATIVES_PUBLIC_QUERY_METHODS).sort())
    expect(registered).toHaveLength(Object.keys(DERIVATIVES_PUBLIC_QUERY_METHODS).length)
  })

  it('未绑读口时 7 条 handler 全部回显式 unavailable', async () => {
    const { handlers, register } = harness()
    registerDerivativesQueryIpc(PRODUCT_ID, register as never, derivativesQueryReadServices)
    const call = (method: string, payload: unknown) => handlers.get(method)!(payload)
    await expect(call(DERIVATIVES_PUBLIC_QUERY_METHODS.queryFundingRateHistory, { asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'funding-rate-history-query-unavailable'
    })
    await expect(call(DERIVATIVES_PUBLIC_QUERY_METHODS.queryOpenInterestHistory, { asOf: AS_OF, window: '24h' }))
      .resolves.toEqual({ state: 'unavailable', failureCode: 'open-interest-history-query-unavailable' })
    for (const method of [
      DERIVATIVES_PUBLIC_QUERY_METHODS.queryLongShortRatio,
      DERIVATIVES_PUBLIC_QUERY_METHODS.queryLiquidationMapReference,
      DERIVATIVES_PUBLIC_QUERY_METHODS.queryFootprintDensity
    ]) {
      await expect(call(method, { asOf: AS_OF, asset: 'btc' })).resolves.toMatchObject({ state: 'unavailable' })
    }
    await expect(call(DERIVATIVES_PUBLIC_QUERY_METHODS.queryCockpitReadings, { asOf: AS_OF, asset: 'btc' })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'cockpit-readings-query-unavailable'
    })
    await expect(call(DERIVATIVES_PUBLIC_QUERY_METHODS.queryCockpitExtras, { asOf: AS_OF, asset: 'btc' })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'cockpit-extras-query-unavailable'
    })
  })

  it('绑读口后按通道转发；funding/OI 畸形入参回 unavailable，不调读口', async () => {
    const readFunding = vi.fn(async () => ({ state: 'empty' as const }))
    const readPositioning = vi.fn(async () => ({ state: 'empty' as const }))
    configureDerivativesReadPorts({
      fundingRateHistoryStore: { read: readFunding },
      perpetualPositioningStore: { read: readPositioning },
      queryCockpitReadings: async () => ({ state: 'ready', value: 'readings' }),
      queryCockpitExtras: async () => ({ state: 'ready', value: 'extras' }),
      queryLongShortRatio: async () => ({ state: 'empty', asOf: AS_OF }),
      queryLiquidationMapReference: async () => ({ state: 'empty', asOf: AS_OF }),
      queryFootprintDensity: async () => ({ state: 'empty', asOf: AS_OF })
    })
    const { handlers, register } = harness()
    registerDerivativesQueryIpc(PRODUCT_ID, register as never, derivativesQueryReadServices)
    const call = (method: string, payload: unknown) => handlers.get(method)!(payload)
    await expect(call(DERIVATIVES_PUBLIC_QUERY_METHODS.queryFundingRateHistory, { asOf: AS_OF })).resolves.toEqual({
      state: 'empty',
      asOf: AS_OF
    })
    await expect(call(DERIVATIVES_PUBLIC_QUERY_METHODS.queryOpenInterestHistory, { asOf: AS_OF, window: '24h' }))
      .resolves.toEqual({ state: 'empty', asOf: AS_OF, window: '24h' })
    await expect(call(DERIVATIVES_PUBLIC_QUERY_METHODS.queryCockpitReadings, { asOf: AS_OF, asset: 'btc' }))
      .resolves.toEqual({ state: 'ready', value: 'readings' })
    await expect(call(DERIVATIVES_PUBLIC_QUERY_METHODS.queryCockpitExtras, { asOf: AS_OF, asset: 'btc' }))
      .resolves.toEqual({ state: 'ready', value: 'extras' })
    await expect(call(DERIVATIVES_PUBLIC_QUERY_METHODS.queryLongShortRatio, { asOf: AS_OF, asset: 'btc' }))
      .resolves.toEqual({ state: 'empty', asOf: AS_OF })
    await expect(call(DERIVATIVES_PUBLIC_QUERY_METHODS.queryFundingRateHistory, { asOf: AS_OF, extra: 1 }))
      .resolves.toEqual({ state: 'unavailable', failureCode: 'funding-rate-history-query-unavailable' })
    await expect(call(DERIVATIVES_PUBLIC_QUERY_METHODS.queryOpenInterestHistory, { asOf: AS_OF, window: '24h', extra: 1 }))
      .resolves.toEqual({ state: 'unavailable', failureCode: 'open-interest-history-query-unavailable' })
    expect(readFunding).toHaveBeenCalledTimes(1)
    expect(readPositioning).toHaveBeenCalledTimes(1)
  })
})
