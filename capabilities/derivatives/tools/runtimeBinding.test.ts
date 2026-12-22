import { afterEach, describe, expect, it, vi } from 'vitest'

import { createCapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'

import { configureDerivativesRuntime } from '../analysis/positioningSnapshot'
import { handleGetFundingRateHistory, handleGetOpenInterestHistory } from './dashboardFactTools'

const AS_OF = '2026-12-21T00:00:00.000Z'

afterEach(() => configureDerivativesRuntime(undefined))

describe('derivatives tool runtime binding', () => {
  it('binds funding and open-interest tools to the derivatives read port from unified ports', async () => {
    const funding = {
      queryFundingRateHistory: vi.fn(async ({ asOf }: Readonly<{ asOf: string }>) => ({ state: 'available' as const, asOf })),
      queryOpenInterestHistory: vi.fn(async ({ asOf }: Readonly<{ asOf: string }>) => ({ state: 'available' as const, asOf })),
      hasFuturesCrowding: () => false
    }
    configureDerivativesRuntime({
      now: () => AS_OF,
      readPorts: createCapabilityReadPortLookup([{ capabilityId: 'derivatives', readPorts: { funding } }])
    })

    await expect(handleGetFundingRateHistory({ asOf: AS_OF })).resolves.toEqual({ state: 'available', asOf: AS_OF })
    await expect(handleGetOpenInterestHistory({ asOf: AS_OF, window: '24h' })).resolves.toEqual({
      state: 'available',
      asOf: AS_OF
    })
    expect(funding.queryFundingRateHistory).toHaveBeenCalledWith({ asOf: AS_OF })
    expect(funding.queryOpenInterestHistory).toHaveBeenCalledWith({ asOf: AS_OF, window: '24h' })
  })

  it('clears the tool bindings when the runtime is reset', async () => {
    configureDerivativesRuntime(undefined)
    await expect(handleGetFundingRateHistory({ asOf: AS_OF })).resolves.toMatchObject({
      state: 'unavailable',
      failureCode: 'funding-rate-history-query-unavailable'
    })
    await expect(handleGetOpenInterestHistory({ asOf: AS_OF, window: '24h' })).resolves.toMatchObject({
      state: 'unavailable',
      failureCode: 'open-interest-history-query-unavailable'
    })
  })
})
