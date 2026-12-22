import { afterEach, describe, expect, it } from 'vitest'

import { createCapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'

import { DERIVATIVES_PUBLIC_QUERY_METHODS } from '../contracts/publicQueryMethods'
import { configureDerivativesReadPorts } from '../public-query/derivativesReadPorts'
import { configureDerivativesRuntime, type DerivativesRuntimePorts } from './positioningSnapshot'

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

afterEach(() => {
  configureDerivativesRuntime(undefined)
  configureDerivativesReadPorts(undefined)
})

function platformPorts(register: ReturnType<typeof harness>['register']): DerivativesRuntimePorts {
  return {
    now: () => AS_OF,
    readPorts: createCapabilityReadPortLookup([]),
    productId: PRODUCT_ID,
    ipc: { register: register as never, emit: () => {} }
  }
}

describe('configureDerivativesRuntime 自注册 IPC（ports.ipc.register）', () => {
  it('统一端口带 productId/ipc 时，7 条 derivatives 通道全部注册', () => {
    const { register, registered } = harness()
    configureDerivativesRuntime(platformPorts(register))
    expect(registered.every(entry => entry.productId === PRODUCT_ID)).toBe(true)
    expect(registered.map(entry => entry.method).sort())
      .toEqual(Object.values(DERIVATIVES_PUBLIC_QUERY_METHODS).sort())
  })

  it('handler 延迟取读口：configure 后再绑定读口也能读到', async () => {
    const { handlers, register } = harness()
    configureDerivativesRuntime(platformPorts(register))
    const read = handlers.get(DERIVATIVES_PUBLIC_QUERY_METHODS.queryCockpitReadings)!
    await expect(read({ asOf: AS_OF, asset: 'btc' })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'cockpit-readings-query-unavailable'
    })
    configureDerivativesReadPorts({
      queryCockpitReadings: async () => ({ state: 'ready', value: 'readings' })
    })
    await expect(read({ asOf: AS_OF, asset: 'btc' })).resolves.toEqual({ state: 'ready', value: 'readings' })
  })

  it('没有 productId/ipc 的统一端口形状不注册（旧测试/过渡装配），不抛错', () => {
    const { registered } = harness()
    configureDerivativesRuntime({
      now: () => AS_OF,
      readPorts: createCapabilityReadPortLookup([])
    })
    expect(registered).toEqual([])
  })
})
