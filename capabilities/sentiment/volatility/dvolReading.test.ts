import { describe, expect, it } from 'vitest'

import { readDvol, readDvolSeries } from './dvolReading'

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

describe('readDvolSeries（B16/B9：库内每天 1 点、400 天的日序列）', () => {
  const rows = [
    { day: '2026-12-10', observedAt: '2026-12-10T01:00:00.000Z', value: 60.1 },
    { day: '2026-12-11', observedAt: '2026-12-11T01:00:00.000Z', value: 61.2 },
    { day: '2026-12-12', observedAt: '2026-12-12T01:00:00.000Z', value: 62.3 }
  ]

  it('returns the newest N UTC days, newest first, and never fills a missing day', () => {
    const read = readDvolSeries({ index: 'BTC', days: 2, readSeries: () => rows })
    expect(read).toEqual({
      state: 'available', index: 'BTC',
      points: [
        { day: '2026-12-12', observedAt: '2026-12-12T01:00:00.000Z', value: 62.3 },
        { day: '2026-12-11', observedAt: '2026-12-11T01:00:00.000Z', value: 61.2 }
      ]
    })
    const gapped = readDvolSeries({ index: 'BTC', days: 3, readSeries: () => [rows[0]!, rows[2]!] })
    expect(gapped.state === 'available' && gapped.points.map(point => point.day)).toEqual(['2026-12-12', '2026-12-10'])
  })

  it('cuts at asOf: a point collected after the cutoff is not returned', () => {
    const read = readDvolSeries({
      index: 'ETH', days: 5, asOf: '2026-12-11T12:00:00.000Z', readSeries: () => rows
    })
    expect(read.state === 'available' && read.points.map(point => point.day)).toEqual(['2026-12-11', '2026-12-10'])
  })

  it('answers empty when that index has no rows, not zero', () => {
    expect(readDvolSeries({ index: 'ETH', days: 7, readSeries: () => [] })).toEqual({ state: 'empty' })
  })

  it('separates a failed store read from a missing row and rejects unusable input', () => {
    expect(readDvolSeries({ index: 'BTC', days: 7, readSeries: () => { throw new Error('disk') } }))
      .toEqual({ state: 'unavailable', failureCode: 'read-failed' })
    expect(readDvolSeries({ index: 'BTC', days: 0, readSeries: () => rows }))
      .toEqual({ state: 'unavailable', failureCode: 'invalid-input' })
    expect(readDvolSeries({ index: 'BTC', days: 7, asOf: 'not-a-time', readSeries: () => rows }))
      .toEqual({ state: 'unavailable', failureCode: 'invalid-input' })
  })

  it('refuses a stored row that is not a usable reading', () => {
    expect(readDvolSeries({
      index: 'BTC', days: 7,
      readSeries: () => [{ day: '2026-12-12', observedAt: '2026-12-12T01:00:00.000Z', value: 0 }]
    })).toEqual({ state: 'unavailable', failureCode: 'dvol-reading-invalid' })
  })

  it('reads BTC and ETH independently', () => {
    const store: Record<string, number> = { BTC: 62.3, ETH: 74.9 }
    const btc = readDvolSeries({ index: 'BTC', days: 1, readSeries: () => [{ ...rows[2]!, value: store.BTC! }] })
    const eth = readDvolSeries({ index: 'ETH', days: 1, readSeries: () => [{ ...rows[2]!, value: store.ETH! }] })
    expect(btc.state === 'available' && btc.points[0]?.value).toBe(62.3)
    expect(eth.state === 'available' && eth.points[0]?.value).toBe(74.9)
  })
})
