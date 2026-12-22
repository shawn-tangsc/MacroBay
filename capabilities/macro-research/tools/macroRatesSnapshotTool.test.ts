import { afterEach, describe, expect, it } from 'vitest'

import {
  handleGetMacroRatesSnapshot,
  macroRatesSnapshotTool,
  setMacroRatesSnapshotToolReader
} from './macroRatesSnapshotTool'

afterEach(() => {
  setMacroRatesSnapshotToolReader(undefined)
})

describe('get_macro_rates_snapshot capability tool', () => {
  it('declares the read-only metadata the platform registers', () => {
    expect(macroRatesSnapshotTool).toMatchObject({
      readOnly: true,
      requiresTemporalBoundary: false,
      requiresApproval: 'never',
      handlerKey: 'get-macro-rates-snapshot',
      timeoutMs: 5_000
    })
    expect(macroRatesSnapshotTool.description).toContain('official-daily-close')
  })

  it('fails closed to unavailable when the product has not wired the snapshot reader', async () => {
    await expect(handleGetMacroRatesSnapshot()).resolves.toEqual({ state: 'unavailable' })
  })

  it('answers with the same rates snapshot the panel reads', async () => {
    const snapshot = {
      state: 'available' as const,
      asOf: '2026-10-14T12:00:00.000Z',
      readings: [{ seriesId: 'DGS10', metricKey: 'US_10Y_YIELD', actual: 4.15, previous: 4.13, period: '2026-10-13', window: [] }],
      spreads: [],
      caveats: ['official-daily-close']
    }
    setMacroRatesSnapshotToolReader(() => snapshot as never)
    await expect(handleGetMacroRatesSnapshot()).resolves.toBe(snapshot)
  })

  it('turns a throwing reader into unavailable instead of inventing a value', async () => {
    setMacroRatesSnapshotToolReader(() => { throw new Error('store-failed') })
    await expect(handleGetMacroRatesSnapshot()).resolves.toEqual({ state: 'unavailable' })
  })
})
