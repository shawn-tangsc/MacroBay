import { describe, expect, it, vi } from 'vitest'

import { createProductIpcRegistry } from '@platform/desktop/ipc/productIpcRegistry'
import { macroMarketSnapshotPublicPolicy } from '../contracts/macroMarketSnapshotContracts'
import { dashboardFeedStatusPublicPolicy } from '../contracts/dashboardFeedStatusContracts'
import {
  createDashboardFeedStatusIpcHandler, createMacroMarketSnapshotIpcHandler, registerMacroMarketReadIpc
} from './macroMarketIpc'

describe('market-watch macro market read IPC handlers', () => {
  it('registers the two read methods and normalizes empty-request / snapshot failures', async () => {
    const registry = createProductIpcRegistry()
    const PRODUCT_ID = 'market' + '-intelligence'
    const query = {
      snapshot: vi.fn(() => ({ state: 'empty' as const, asOf: '2026-12-20T00:00:00.000Z', readings: [], caveats: [] })),
      readiness: async () => ({ enabled: true, hasCredential: true })
    }
    const feedStatus = {
      status: async () => [{ sourceId: 'twelve-data-market' as const, enabled: true, hasCredential: true }]
    }
    registerMacroMarketReadIpc(PRODUCT_ID, registry.register, query, feedStatus)
    expect(registry.seal().map(item => item.method).sort()).toEqual([
      dashboardFeedStatusPublicPolicy.method, macroMarketSnapshotPublicPolicy.method
    ].sort())
    expect(await registry.invoke(PRODUCT_ID, macroMarketSnapshotPublicPolicy.method, { unexpected: true }))
      .toEqual({ state: 'unavailable' })
    expect(await registry.invoke(PRODUCT_ID, macroMarketSnapshotPublicPolicy.method, {})).toMatchObject({
      state: 'empty',
      source: { enabled: true, hasCredential: true }
    })
    expect(await registry.invoke(PRODUCT_ID, dashboardFeedStatusPublicPolicy.method, {})).toEqual({
      state: 'available',
      sources: [{ sourceId: 'twelve-data-market', enabled: true, hasCredential: true }]
    })
    expect(await registry.invoke(PRODUCT_ID, dashboardFeedStatusPublicPolicy.method, { bad: true })).toEqual({
      state: 'unavailable', reason: 'notes-unreadable'
    })
  })

  it('forwards the dollar source selection to the snapshot query', async () => {
    const snapshot = vi.fn(() => ({ state: 'empty' as const, asOf: '2026-12-20T00:00:00.000Z', readings: [], caveats: [] }))
    const handler = createMacroMarketSnapshotIpcHandler({
      snapshot,
      readiness: async () => ({ enabled: true, hasCredential: true })
    })
    await expect(handler({ dollarSourceId: 'twelve-data-market' })).resolves.toMatchObject({ state: 'empty' })
    expect(snapshot).toHaveBeenCalledWith({ dollarSourceId: 'twelve-data-market' })
  })

  it('keeps an already-read snapshot available when readiness alone fails', async () => {
    const handler = createMacroMarketSnapshotIpcHandler({
      snapshot: () => ({ state: 'empty' as const, asOf: '2026-12-20T00:00:00.000Z', readings: [], caveats: [] }),
      readiness: async () => { throw new Error('data-sources: read-ports-not-configured') }
    })
    await expect(handler({})).resolves.toMatchObject({
      state: 'empty',
      source: { enabled: false, hasCredential: false }
    })
  })

  it('returns structured unavailable when the snapshot query or feed status throws', async () => {
    const snapshotHandler = createMacroMarketSnapshotIpcHandler({
      snapshot: () => { throw new Error('store down') },
      readiness: async () => ({ enabled: false, hasCredential: false })
    })
    await expect(snapshotHandler({})).resolves.toEqual({ state: 'unavailable' })
    const feedHandler = createDashboardFeedStatusIpcHandler({
      status: async () => { throw new Error('notes unreadable') }
    })
    await expect(feedHandler({})).resolves.toEqual({ state: 'unavailable', reason: 'notes-unreadable' })
  })
})
