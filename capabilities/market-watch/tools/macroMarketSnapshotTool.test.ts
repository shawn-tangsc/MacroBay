import { afterEach, describe, expect, it } from 'vitest'

import {
  handleGetMacroMarketSnapshot,
  macroMarketSnapshotTool,
  setMacroMarketSnapshotToolReader
} from './macroMarketSnapshotTool'

type JsonRecord = Record<string, unknown>

const record = (value: unknown): JsonRecord => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('expected an object')
  return value as JsonRecord
}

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

  it('describes the dollar, gold and offshore yuan rows with the full return ladder', () => {
    expect(macroMarketSnapshotTool.description).toContain('离岸人民币')
    expect(macroMarketSnapshotTool.description).toContain('usd-cnh')
    for (const window of ['15m', '1h', '4h', '24h', '7d']) {
      expect(macroMarketSnapshotTool.description).toContain(window)
    }
    expect(macroMarketSnapshotTool.title?.['zh-CN']).toContain('离岸人民币')
    expect(macroMarketSnapshotTool.title?.['en-US']).toContain('offshore yuan')
  })

  it('output schema names every series it can return and every return window', () => {
    const properties = record(macroMarketSnapshotTool.outputSchema.properties)
    const readingItems = record(record(properties.readings).items)
    const readingProps = record(readingItems.properties)
    expect(record(readingProps.seriesId).enum).toEqual(
      expect.arrayContaining(['dxy-real', 'dxy-synthetic', 'xau-usd', 'usd-cnh'])
    )
    const returnProps = record(record(readingProps.returns).properties)
    expect(Object.keys(returnProps)).toEqual(['15m', '1h', '4h', '24h', '7d'])
    for (const window of ['15m', '1h', '4h', '24h', '7d']) {
      expect(record(returnProps[window]).type).toBe('number')
    }
    for (const flag of ['synthetic', 'live', 'sourceFailure']) expect(readingProps).toHaveProperty(flag)
    const liveProps = record(record(readingProps.live).properties)
    expect(Object.keys(liveProps)).toEqual(expect.arrayContaining(['state', 'price', 'atMs']))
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

  it('returns the offshore yuan row and its window returns unchanged', async () => {
    const snapshot = {
      state: 'available' as const,
      asOf: '2026-12-25T01:00:00.000Z',
      readings: [{
        seriesId: 'usd-cnh',
        level: 7.1234,
        atMs: Date.parse('2026-12-25T01:00:00.000Z'),
        returns: { '15m': 0.01, '1h': 0.02, '4h': 0.03, '24h': 0.04, '7d': 0.05 }
      }],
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
