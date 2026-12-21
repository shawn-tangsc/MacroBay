import { describe, expect, it, vi } from 'vitest'

import { capitalConditionsSnapshotPolicy } from '../contracts/capitalConditionsQueryContracts'
import {
  configureFundsLedgerReadPorts,
  createCapitalConditionsReadPort,
  fundsLedgerReadPorts,
  fundsLedgerReadPortsConfigured
} from './capitalConditionsReadPorts'

const asOf = '2026-12-01T00:00:00.000Z'

describe('capital conditions read port', () => {
  it('answers unavailable with the policy failure code when no query service is wired', async () => {
    const port = createCapitalConditionsReadPort()
    await expect(port.queryCapitalConditionsSnapshot({ asOf })).resolves.toEqual({
      state: 'unavailable',
      failureCode: capitalConditionsSnapshotPolicy.unavailableFailureCode
    })
  })

  it('forwards the exact input to the wired query service and returns its result unchanged', async () => {
    const result = { state: 'empty', asOf } as const
    const query = vi.fn(async () => result)
    const port = createCapitalConditionsReadPort({ capitalConditionsQuery: { query } })

    await expect(port.queryCapitalConditionsSnapshot({ asOf })).resolves.toBe(result)
    expect(query).toHaveBeenCalledWith({ asOf })
  })

  it('exposes the configured public read-port object and clears back to unavailable', async () => {
    configureFundsLedgerReadPorts(undefined)
    expect(fundsLedgerReadPortsConfigured()).toBe(false)
    await expect(fundsLedgerReadPorts.queryCapitalConditionsSnapshot({ asOf })).resolves.toEqual({
      state: 'unavailable',
      failureCode: capitalConditionsSnapshotPolicy.unavailableFailureCode
    })

    const result = { state: 'empty', asOf } as const
    const query = vi.fn(async () => result)
    configureFundsLedgerReadPorts({ capitalConditionsQuery: { query } })
    expect(fundsLedgerReadPortsConfigured()).toBe(true)
    await expect(fundsLedgerReadPorts.queryCapitalConditionsSnapshot({ asOf })).resolves.toBe(result)
    expect(query).toHaveBeenCalledWith({ asOf })

    configureFundsLedgerReadPorts(undefined)
    expect(fundsLedgerReadPortsConfigured()).toBe(false)
    await expect(fundsLedgerReadPorts.queryCapitalConditionsSnapshot({ asOf })).resolves.toEqual({
      state: 'unavailable',
      failureCode: capitalConditionsSnapshotPolicy.unavailableFailureCode
    })
  })
})
