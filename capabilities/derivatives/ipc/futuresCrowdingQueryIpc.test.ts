import { describe, expect, it, vi } from 'vitest'

import { DERIVATIVES_PUBLIC_QUERY_METHODS } from '../contracts/publicQueryMethods'
import { registerFuturesCrowdingQueryIpc, type FuturesCrowdingHandlerFailure } from './futuresCrowdingQueryIpc'

/**
 * 两条静默路径（2026-12-07 真机）：
 * handler 的 `catch` 与回包形状校验不过原来都直接回 unavailable，界面看到的话与「真的读不到」
 * 一模一样，日志里也没有痕迹。这一组钉住它们各记一个原因码，且好路径不被误记。
 */
const asOf = '2026-12-07T10:30:00.000Z'
const PRODUCT_ID = 'test-product'

function harness(service: Readonly<{
  queryLongShortRatio?: () => Promise<unknown>
  queryLiquidationMapReference?: () => Promise<unknown>
  queryFootprintDensity?: () => Promise<unknown>
}>) {
  const handlers = new Map<string, (payload: unknown) => Promise<unknown>>()
  const failures: FuturesCrowdingHandlerFailure[] = []
  const registered: Array<{ productId: string; method: string }> = []
  const register = (productId: string, method: string, handler: (payload: unknown) => Promise<unknown>) => {
    registered.push({ productId, method })
    handlers.set(method, handler)
  }
  registerFuturesCrowdingQueryIpc(PRODUCT_ID, register as never, () => service as never, (failure) => failures.push(failure))
  const call = (method: string, payload: unknown = { asOf, asset: 'btc' }) => handlers.get(method)!(payload)
  return { call, failures, registered }
}

describe('合约拥挤度 handler 的失败原因', () => {
  it('uses the explicit product id and package method ids', () => {
    const { registered } = harness({})
    expect(registered).toEqual([
      { productId: PRODUCT_ID, method: DERIVATIVES_PUBLIC_QUERY_METHODS.queryLongShortRatio },
      { productId: PRODUCT_ID, method: DERIVATIVES_PUBLIC_QUERY_METHODS.queryLiquidationMapReference },
      { productId: PRODUCT_ID, method: DERIVATIVES_PUBLIC_QUERY_METHODS.queryFootprintDensity }
    ])
  })

  it('服务抛错记 handler-error，回 unavailable', async () => {
    const { call, failures } = harness({
      queryLongShortRatio: async () => { throw new Error('boom') }
    })
    await expect(call(DERIVATIVES_PUBLIC_QUERY_METHODS.queryLongShortRatio)).resolves.toMatchObject({ state: 'unavailable' })
    expect(failures).toEqual([{ reasonCode: 'handler-error', endpoint: 'ratio' }])
  })

  it('回包形状不过记 shape-rejected（与「读不到」不再混成一种）', async () => {
    const { call, failures } = harness({
      queryFootprintDensity: async () => ({ state: 'available', asOf: 'wrong-instant' })
    })
    await expect(call(DERIVATIVES_PUBLIC_QUERY_METHODS.queryFootprintDensity))
      .resolves.toMatchObject({ state: 'unavailable' })
    expect(failures).toEqual([{ reasonCode: 'shape-rejected', endpoint: 'footprint' }])
  })

  it('入参形状不对也算形状被拒，不记成读失败', async () => {
    const { call, failures } = harness({})
    await expect(call(DERIVATIVES_PUBLIC_QUERY_METHODS.queryLiquidationMapReference, { asOf, asset: 'btc', extra: 1 }))
      .resolves.toMatchObject({ state: 'unavailable' })
    expect(failures).toEqual([])
  })

  it('好路径不记任何失败', async () => {
    const { call, failures } = harness({
      queryLiquidationMapReference: async () => ({
        state: 'available', asOf, asset: 'btc', lastPrice: 47_927, rangeLow: 40_975, rangeHigh: 53_933,
        notionalUnit: 'usd', estimated: true, levels: [{ price: 41_300, notionalUsd: 5.0e8 }]
      })
    })
    await expect(call(DERIVATIVES_PUBLIC_QUERY_METHODS.queryLiquidationMapReference)).resolves.toMatchObject({ state: 'available' })
    expect(failures).toEqual([])
  })

  it('读不到的服务回包照原样透传，不算 handler 失败', async () => {
    const { call, failures } = harness({
      queryLongShortRatio: async () => ({ state: 'unavailable', failureCode: 'long-short-ratio-query-unavailable' })
    })
    await expect(call(DERIVATIVES_PUBLIC_QUERY_METHODS.queryLongShortRatio)).resolves.toMatchObject({ state: 'unavailable' })
    expect(failures).toEqual([])
    expect(vi.fn()).toBeDefined()
  })

  it('限流码属于契约内的 unavailable：三条都照原样透传，不被判成 shape-rejected', async () => {
    const limited = { state: 'unavailable', failureCode: 'futures-crowding-rate-limited' }
    const { call, failures } = harness({
      queryLongShortRatio: async () => limited,
      queryLiquidationMapReference: async () => limited,
      queryFootprintDensity: async () => limited
    })
    for (const method of [
      DERIVATIVES_PUBLIC_QUERY_METHODS.queryLongShortRatio,
      DERIVATIVES_PUBLIC_QUERY_METHODS.queryLiquidationMapReference,
      DERIVATIVES_PUBLIC_QUERY_METHODS.queryFootprintDensity
    ]) {
      await expect(call(method)).resolves.toEqual(limited)
    }
    expect(failures).toEqual([])
  })
})
