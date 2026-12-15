import { describe, expect, it } from 'vitest'

import { readVix } from './vixReading'

const DAY = Date.UTC(2026, 11, 10) // 2026-12-10T00:00:00.000Z

describe('readVix', () => {
  it('passes the stored day and value through, with the day as the observation instant', () => {
    const reading = readVix({ readLatest: () => ({ atMs: DAY, value: 26.23 }) })
    expect(reading).toEqual({
      state: 'available',
      value: 26.23,
      observedAt: '2026-12-10T00:00:00.000Z',
      unit: 'index'
    })
  })

  it('reports empty — not zero — when the series has not stored a row yet', () => {
    const reading = readVix({ readLatest: () => undefined })
    expect(reading).toEqual({ state: 'empty' })
  })

  it('keeps a real zero as an available reading', () => {
    // 0 是「波动率很低」这个真实读数；把它读成 empty 就是把数弄丢了。
    expect(readVix({ readLatest: () => ({ atMs: DAY, value: 0 }) })).toEqual({
      state: 'available', value: 0, observedAt: '2026-12-10T00:00:00.000Z', unit: 'index'
    })
  })

  it('separates a failed read from a missing row', () => {
    expect(readVix({ readLatest: () => { throw new Error('disk') } }))
      .toEqual({ state: 'unavailable', failureCode: 'read-failed' })
  })

  it('refuses a row that is not a usable daily reading instead of guessing one', () => {
    expect(readVix({ readLatest: () => ({ atMs: Number.NaN, value: 20 }) }))
      .toEqual({ state: 'unavailable', failureCode: 'reading-invalid' })
    expect(readVix({ readLatest: () => ({ atMs: DAY, value: Number.POSITIVE_INFINITY }) }))
      .toEqual({ state: 'unavailable', failureCode: 'reading-invalid' })
  })
})
