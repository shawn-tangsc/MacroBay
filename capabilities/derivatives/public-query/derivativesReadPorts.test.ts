import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  configureDerivativesReadPorts,
  createDerivativesReadPorts,
  derivativesReadPorts,
  derivativesReadPortsConfigured
} from './derivativesReadPorts'

const AS_OF = '2026-12-21T00:00:00.000Z'

afterEach(() => configureDerivativesReadPorts(undefined))

describe('derivativesReadPorts（manifest readPorts 导出对象）', () => {
  it('未配置时四个方法回显式 unavailable，不伪造空读数', async () => {
    expect(derivativesReadPortsConfigured()).toBe(false)
    await expect(derivativesReadPorts.funding.queryFundingRateHistory({ asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'funding-rate-history-query-unavailable'
    })
    await expect(derivativesReadPorts.funding.queryOpenInterestHistory({ asOf: AS_OF, window: '24h' })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'open-interest-history-query-unavailable'
    })
    expect(derivativesReadPorts.funding.hasFuturesCrowding?.()).toBe(false)
    await expect(derivativesReadPorts.funding.queryFuturesCrowdingSnapshot?.({ asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable'
    })
  })

  it('绑定 stores 后经包内查询实现读库；unavailable 状态由查询实现给出', async () => {
    const readFunding = vi.fn(async () => ({ state: 'empty' as const }))
    const readPositioning = vi.fn(async () => ({ state: 'empty' as const }))
    configureDerivativesReadPorts({
      fundingRateHistoryStore: { read: readFunding },
      perpetualPositioningStore: { read: readPositioning },
      hasFuturesCrowding: () => true,
      queryFuturesCrowdingSnapshot: async () => ({ state: 'empty' })
    })
    expect(derivativesReadPortsConfigured()).toBe(true)
    await expect(derivativesReadPorts.funding.queryFundingRateHistory({ asOf: AS_OF })).resolves.toEqual({
      state: 'empty',
      asOf: AS_OF
    })
    await expect(derivativesReadPorts.funding.queryOpenInterestHistory({ asOf: AS_OF, window: '24h' })).resolves.toEqual({
      state: 'empty',
      asOf: AS_OF,
      window: '24h'
    })
    expect(readFunding).toHaveBeenCalledTimes(1)
    expect(readPositioning).toHaveBeenCalledTimes(1)
    expect(derivativesReadPorts.funding.hasFuturesCrowding?.()).toBe(true)
    await expect(derivativesReadPorts.funding.queryFuturesCrowdingSnapshot?.({ asOf: AS_OF })).resolves.toEqual({
      state: 'empty'
    })
  })

  it('只绑定部分读口时，未绑定的那一项仍回 unavailable（不借用别的读数）', async () => {
    configureDerivativesReadPorts({
      perpetualPositioningStore: { read: vi.fn(async () => ({ state: 'empty' as const })) }
    })
    await expect(derivativesReadPorts.funding.queryFundingRateHistory({ asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'funding-rate-history-query-unavailable'
    })
    await expect(derivativesReadPorts.funding.queryFuturesCrowdingSnapshot?.({ asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable'
    })
    expect(derivativesReadPorts.funding.hasFuturesCrowding?.()).toBe(false)
  })

  it('createDerivativesReadPorts 返回冻结的嵌套 funding 对象', () => {
    const port = createDerivativesReadPorts()
    expect(Object.isFrozen(port)).toBe(true)
    expect(Object.isFrozen(port.funding)).toBe(true)
    expect(Object.keys(port)).toEqual(['funding'])
  })
})
