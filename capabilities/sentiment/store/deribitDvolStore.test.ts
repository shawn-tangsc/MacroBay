import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { createJsonFileStorage } from '@platform/storage/jsonFileStorage'

import { createDvolPointStore, EMPTY_DVOL_STORE, utcDayOf } from './deribitDvolStore'

const snapshot = (observedAt: string, btc: number | undefined, eth: number | undefined) => ({
  state: 'available' as const,
  readings: [
    ...(btc === undefined ? [] : [{ index: 'BTC' as const, value: btc, observedAt }]),
    ...(eth === undefined ? [] : [{ index: 'ETH' as const, value: eth, observedAt }])
  ],
  missing: [...(btc === undefined ? ['BTC' as const] : []), ...(eth === undefined ? ['ETH' as const] : [])],
  observedAt
})

function filePath(): string {
  return join(mkdtempSync(join(tmpdir(), 'dvol-store-')), 'deribit-dvol-points.json')
}

describe('DVOL 日点存储', () => {
  it('starts empty and says so instead of inventing a reading', async () => {
    const store = createDvolPointStore({ storage: createJsonFileStorage(filePath(), EMPTY_DVOL_STORE) })
    await store.load()
    expect(store.readLatest('BTC')).toBeUndefined()
    expect(store.readLatest('ETH')).toBeUndefined()
    expect(store.readState()).toEqual(EMPTY_DVOL_STORE)
  })

  it('keeps one point per index per UTC day and replaces the same day', async () => {
    const store = createDvolPointStore({ storage: createJsonFileStorage(filePath(), EMPTY_DVOL_STORE) })
    await store.load()
    await store.recordSnapshot(snapshot('2026-12-13T01:24:00.000Z', 68.37, 74.89))
    expect(store.readLatest('BTC')).toEqual({ index: 'BTC', day: '2026-12-13', observedAt: '2026-12-13T01:24:00.000Z', value: 68.37 })
    expect(store.readLatest('ETH')!.value).toBe(74.89)

    // 同一天再采到：替换，不追加第二行。
    await store.recordSnapshot(snapshot('2026-12-13T05:00:00.000Z', 69.1, 75.2))
    expect(store.readState().points).toHaveLength(2)
    expect(store.readLatest('BTC')!.value).toBe(69.1)
    expect(store.readLatest('BTC')!.observedAt).toBe('2026-12-13T05:00:00.000Z')
  })

  it('keeps each index independent: one leg missing is not zero and not the other leg', async () => {
    const store = createDvolPointStore({ storage: createJsonFileStorage(filePath(), EMPTY_DVOL_STORE) })
    await store.load()
    await store.recordSnapshot(snapshot('2026-12-13T01:24:00.000Z', 68.37, undefined))
    expect(store.readLatest('BTC')!.value).toBe(68.37)
    expect(store.readLatest('ETH')).toBeUndefined()
  })

  it('records a failed round without touching the stored readings', async () => {
    const store = createDvolPointStore({ storage: createJsonFileStorage(filePath(), EMPTY_DVOL_STORE) })
    await store.load()
    await store.recordSnapshot(snapshot('2026-12-12T01:00:00.000Z', 66.5, 73.1))
    await store.recordFailure({ at: '2026-12-13T01:00:00.000Z', failureCode: 'connection-unavailable' })
    expect(store.readState().consecutiveFailures).toBe(1)
    expect(store.readLatest('BTC')!.day).toBe('2026-12-12')
    expect(store.readLatest('ETH')!.value).toBe(73.1)
  })

  it('takes the UTC day from the collection instant, not from a reader clock', () => {
    expect(utcDayOf('2026-12-13T23:59:59.000Z')).toBe('2026-12-13')
  })
})

describe('DVOL 日序列读法', () => {
  it('returns one index only, oldest first, and keeps missing days missing', async () => {
    const store = createDvolPointStore({ storage: createJsonFileStorage(filePath(), EMPTY_DVOL_STORE) })
    await store.load()
    await store.recordSnapshot(snapshot('2026-12-12T01:00:00.000Z', 62.3, 74.9))
    await store.recordSnapshot(snapshot('2026-12-10T01:00:00.000Z', 60.1, 72.1))
    expect(store.readSeries('BTC').map(point => point.day)).toEqual(['2026-12-10', '2026-12-12'])
    expect(store.readSeries('BTC').map(point => point.value)).toEqual([60.1, 62.3])
    expect(store.readSeries('ETH').map(point => point.day)).toEqual(['2026-12-10', '2026-12-12'])
  })

  it('returns an empty series when the index has no point', async () => {
    const store = createDvolPointStore({ storage: createJsonFileStorage(filePath(), EMPTY_DVOL_STORE) })
    await store.load()
    expect(store.readSeries('BTC')).toEqual([])
  })
})
