import { afterEach, describe, expect, it } from 'vitest'

import {
  handleGetMacroMarketSnapshot,
  macroMarketSnapshotTool,
  setMacroMarketSnapshotToolReader
} from './macroMarketSnapshotTool'

afterEach(() => {
  setMacroMarketSnapshotToolReader(undefined)
})

describe('get_macro_market_snapshot capability tool', () => {
  it('declares the read-only metadata the platform registers', () => {
    expect(macroMarketSnapshotTool).toMatchObject({
      readOnly: true,
      requiresTemporalBoundary: false,
      requiresApproval: 'never',
      handlerKey: 'get-macro-market-snapshot',
      timeoutMs: 5_000
    })
    expect(macroMarketSnapshotTool.inputSchema).toMatchObject({ type: 'object', additionalProperties: false })
  })

  it('fails closed to unavailable when the product has not wired the snapshot reader', async () => {
    await expect(handleGetMacroMarketSnapshot()).resolves.toEqual({ state: 'unavailable' })
  })

  it('answers with the same snapshot the panel reads', async () => {
    const snapshot = {
      state: 'available' as const,
      asOf: '2026-10-14T12:00:00.000Z',
      readings: [{ seriesId: 'dxy-real', level: 102.24, atMs: Date.parse('2026-10-14T12:00:00.000Z'), returns: {} }],
      caveats: []
    }
    setMacroMarketSnapshotToolReader(() => snapshot)
    await expect(handleGetMacroMarketSnapshot()).resolves.toBe(snapshot)
  })

  it('turns a throwing reader into unavailable instead of inventing a value', async () => {
    setMacroMarketSnapshotToolReader(() => { throw new Error('store-failed') })
    await expect(handleGetMacroMarketSnapshot()).resolves.toEqual({ state: 'unavailable' })
  })
})
