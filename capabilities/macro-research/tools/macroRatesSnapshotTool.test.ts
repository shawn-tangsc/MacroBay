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
    expect(macroRatesSnapshotTool.description).toContain('history-sample-insufficient')
    expect(macroRatesSnapshotTool.description).toContain('不返回 260 点原始窗口')
  })

  it('fails closed to unavailable when the product has not wired the snapshot reader', async () => {
    await expect(handleGetMacroRatesSnapshot()).resolves.toEqual({ state: 'unavailable' })
  })

  it('answers with the compact analysis view (rows + history), never the raw snapshot / window', async () => {
    const window = Array.from({ length: 61 }, (_unused, index) => ({ period: `2026-09-${String((index % 28) + 1).padStart(2, '0')}`, value: 4 + index * 0.01 }))
    const snapshot = {
      state: 'available' as const,
      asOf: '2026-10-14T12:00:00.000Z',
      readings: [{ seriesId: 'DGS10', metricKey: 'US_10Y_YIELD', actual: 4.6, previous: 4.59, period: '2026-10-13', window }],
      spreads: [],
      caveats: ['official-daily-close']
    }
    setMacroRatesSnapshotToolReader(() => snapshot as never)
    const result = await handleGetMacroRatesSnapshot()
    expect(result).toMatchObject({
      state: 'available', asOf: '2026-10-14T12:00:00.000Z', caveats: ['official-daily-close'],
      rows: [{ rowId: '10y', actual: 4.6, change1d: 1, history: { state: 'available', sampleSize: 61 } }]
    })
    expect(JSON.stringify(result)).not.toContain('"window"')
    expect(result).not.toHaveProperty('readings')
  })

  it('turns a throwing reader into unavailable instead of inventing a value', async () => {
    setMacroRatesSnapshotToolReader(() => { throw new Error('store-failed') })
    await expect(handleGetMacroRatesSnapshot()).resolves.toEqual({ state: 'unavailable' })
  })
})
