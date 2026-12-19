import { describe, expect, it } from 'vitest'

import { readDvol } from './dvolReading'

describe('readDvol（形态同 VIX 那条）', () => {
  it('returns the stored reading with its own collection instant', () => {
    expect(readDvol({
      index: 'BTC',
      readLatest: () => ({ observedAt: '2026-12-13T01:24:00.000Z', value: 68.37 })
    })).toEqual({ state: 'available', index: 'BTC', value: 68.37, observedAt: '2026-12-13T01:24:00.000Z', unit: 'index' })
  })

  it('reports empty — not zero — when that index has no row', () => {
    expect(readDvol({ index: 'ETH', readLatest: () => undefined })).toEqual({ state: 'empty' })
  })

  it('separates a failed read from a missing row', () => {
    expect(readDvol({ index: 'BTC', readLatest: () => { throw new Error('disk') } }))
      .toEqual({ state: 'unavailable', failureCode: 'read-failed' })
  })

  it('refuses a row that is not a usable reading', () => {
    expect(readDvol({ index: 'BTC', readLatest: () => ({ observedAt: '2026-12-13', value: 68.37 }) }))
      .toEqual({ state: 'unavailable', failureCode: 'reading-invalid' })
    expect(readDvol({ index: 'BTC', readLatest: () => ({ observedAt: '2026-12-13T01:24:00.000Z', value: 0 }) }))
      .toEqual({ state: 'unavailable', failureCode: 'reading-invalid' })
  })

  it('keeps BTC and ETH as two readings, never one merged number', () => {
    const store: Record<string, number> = { BTC: 68.37, ETH: 74.89 }
    const btc = readDvol({ index: 'BTC', readLatest: (index) => ({ observedAt: '2026-12-13T01:24:00.000Z', value: store[index]! }) })
    const eth = readDvol({ index: 'ETH', readLatest: (index) => ({ observedAt: '2026-12-13T01:24:00.000Z', value: store[index]! }) })
    expect(btc.state === 'available' && btc.value).toBe(68.37)
    expect(eth.state === 'available' && eth.value).toBe(74.89)
  })
})
