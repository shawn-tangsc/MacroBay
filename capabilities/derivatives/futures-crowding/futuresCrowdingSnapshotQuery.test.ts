import { describe, expect, it } from 'vitest'

import {
  createFuturesCrowdingSnapshotQuery,
  queryFuturesCrowdingSnapshotAsync,
  type FuturesCrowdingSnapshotStore
} from './futuresCrowdingSnapshotQuery'

const AS_OF = '2026-12-07T10:00:00.000Z'
const BUCKET = Date.parse('2026-12-07T09:00:00.000Z')

function store(overrides: Partial<{
  ratio: Awaited<ReturnType<FuturesCrowdingSnapshotStore['readRatioSeries']>>
  footprint: Awaited<ReturnType<FuturesCrowdingSnapshotStore['readFootprint']>>
}> = {}): FuturesCrowdingSnapshotStore {
  return {
    readRatioSeries: async ({ asset }: Readonly<{ asset: 'btc' | 'eth' }>) => overrides.ratio ?? {
      state: 'available' as const,
      value: [
        { bucketMs: BUCKET - 3_600_000, topPositions: 1.8, topAccounts: 2.0, allAccounts: 1.5 },
        { bucketMs: BUCKET, topPositions: asset === 'btc' ? 1.9 : 2.1, topAccounts: 2.2, allAccounts: 1.6 }
      ]
    },
    readFootprint: async ({ asset }: Readonly<{ asset: 'btc' | 'eth' }>) => overrides.footprint ?? {
      state: 'available' as const,
      value: {
        bands: asset === 'btc'
          ? [{ lowPrice: 43_000, highPrice: 43_300, buyBase: 30, sellBase: 10 }, { lowPrice: 43_300, highPrice: 43_600, buyBase: 10, sellBase: 50 }]
          : [{ lowPrice: 2_200, highPrice: 2_220, buyBase: 5, sellBase: 5 }]
      }
    }
  } as FuturesCrowdingSnapshotStore
}

describe('futuresCrowdingSnapshotQuery', () => {
  it('store undefined → no read port (matches the old assembly)', () => {
    expect(createFuturesCrowdingSnapshotQuery(undefined)).toBeUndefined()
  })

  it('reads both assets once, latest ratio bucket and densest footprint band', async () => {
    const snapshot = await queryFuturesCrowdingSnapshotAsync({ store: store(), asOf: AS_OF })
    expect(snapshot.state).toBe('available')
    expect(snapshot.ratios?.btc).toEqual({
      observedAt: '2026-12-07T09:00:00.000Z', topPositions: 1.9, topAccounts: 2.2, allAccounts: 1.6
    })
    expect(snapshot.ratios?.eth?.topPositions).toBe(2.1)
    // BTC 最密带是 43300–43600（60 vs 40），占比 60%；ETH 只有一档，占比 100%。
    expect(snapshot.footprint?.btc).toEqual({ lowPrice: 43_300, highPrice: 43_600, sharePercent: 60 })
    expect(snapshot.footprint?.eth).toEqual({ lowPrice: 2_200, highPrice: 2_220, sharePercent: 100 })
  })

  it('empty when neither ratio nor footprint has a reading', async () => {
    const snapshot = await queryFuturesCrowdingSnapshotAsync({
      store: store({ ratio: { state: 'empty' }, footprint: { state: 'empty' } }),
      asOf: AS_OF
    })
    expect(snapshot).toEqual({ state: 'empty' })
  })

  it('unavailable when any of the four reads is unavailable', async () => {
    const snapshot = await queryFuturesCrowdingSnapshotAsync({
      store: store({ footprint: { state: 'unavailable' } }),
      asOf: AS_OF
    })
    expect(snapshot).toEqual({ state: 'unavailable' })
  })

  it('factory returns the same query bound to the store', async () => {
    const query = createFuturesCrowdingSnapshotQuery(store())!
    await expect(query({ asOf: AS_OF })).resolves.toMatchObject({ state: 'available' })
  })
})
