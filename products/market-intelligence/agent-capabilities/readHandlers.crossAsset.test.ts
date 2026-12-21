import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  handleGetCrossAssetSnapshot,
  setCrossAssetSnapshotToolPort,
  type CrossAssetSnapshotToolPort
} from '@capabilities/market-watch'

const snapshot = { range: '24h' as const, mode: 'current' as const }

function port(input: {
  configuration: { state: 'configured' | 'default'; enabled: boolean } | { state: 'unknown' }
  lease: 'none' | 'active' | 'expired' | 'unknown'
  snapshot?: unknown
}): CrossAssetSnapshotToolPort {
  return {
    queryCrossAssetSnapshot: vi.fn(async () => input.snapshot),
    readConfiguration: async () =>
      input.configuration.state === 'unknown'
        ? { ...input.configuration, enabled: null }
        : input.configuration,
    readLeaseState: async () => input.lease
  }
}

afterEach(() => setCrossAssetSnapshotToolPort(undefined))

describe('handleGetCrossAssetSnapshot interface state', () => {
  it('reports a disabled interface together with an unavailable reading', async () => {
    setCrossAssetSnapshotToolPort(port({ configuration: { state: 'default', enabled: false }, lease: 'none' }))

    const result = (await handleGetCrossAssetSnapshot({ range: '24h' })) as Record<string, unknown>

    expect(result).toMatchObject({
      state: 'unavailable',
      interface: { state: 'default', enabled: false, lease: 'none' }
    })
    expect(JSON.stringify(result)).not.toMatch(/leaseId|https?:/i)
  })

  it('reports an expired lease without hiding the available snapshot', async () => {
    setCrossAssetSnapshotToolPort(port({
      configuration: { state: 'configured', enabled: true },
      lease: 'expired',
      snapshot
    }))

    const result = (await handleGetCrossAssetSnapshot({ range: '24h' })) as Record<string, unknown>

    expect(result).toMatchObject({
      state: 'available',
      snapshot,
      interface: { state: 'configured', enabled: true, lease: 'expired' }
    })
    expect(JSON.stringify(result)).not.toMatch(/leaseId|https?:/i)
  })

  it('reports an active lease on the normal path', async () => {
    setCrossAssetSnapshotToolPort(port({
      configuration: { state: 'configured', enabled: true },
      lease: 'active',
      snapshot
    }))

    const result = (await handleGetCrossAssetSnapshot({ range: '24h' })) as Record<string, unknown>

    expect(result.interface).toEqual({ state: 'configured', enabled: true, lease: 'active' })
  })

  it('keeps an unreadable state unknown instead of calling it closed', async () => {
    setCrossAssetSnapshotToolPort(port({ configuration: { state: 'unknown' }, lease: 'unknown' }))

    const result = (await handleGetCrossAssetSnapshot({ range: '24h' })) as Record<string, unknown>

    expect(result.interface).toEqual({ state: 'unknown', enabled: null, lease: 'unknown' })
  })
})
