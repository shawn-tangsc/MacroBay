import { afterEach, describe, expect, it, vi } from 'vitest'

import { createCapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'

import { configureFundsLedgerRuntime } from '../analysis/capitalSnapshot'
import { handleGetCapitalConditionsSnapshot } from './dashboardFactTools'

const AS_OF = '2026-12-21T00:00:00.000Z'

afterEach(() => configureFundsLedgerRuntime(undefined))

describe('funds-ledger tool runtime binding', () => {
  it('binds capital-conditions tool to the same unified read port configure resolves', async () => {
    const query = vi.fn(async ({ asOf }: Readonly<{ asOf: string }>) => ({ state: 'available' as const, asOf }))
    configureFundsLedgerRuntime({
      now: () => AS_OF,
      readPorts: createCapabilityReadPortLookup([
        { capabilityId: 'funds-ledger', readPorts: { queryCapitalConditionsSnapshot: query } }
      ])
    })
    await expect(handleGetCapitalConditionsSnapshot({ asOf: AS_OF })).resolves.toEqual({
      state: 'available',
      asOf: AS_OF
    })
    expect(query).toHaveBeenCalledWith({ asOf: AS_OF })
  })

  it('clears the tool binding when the runtime is reset', async () => {
    configureFundsLedgerRuntime(undefined)
    await expect(handleGetCapitalConditionsSnapshot({ asOf: AS_OF })).resolves.toMatchObject({
      state: 'unavailable',
      failureCode: 'capital-conditions-query-unavailable'
    })
  })
})
