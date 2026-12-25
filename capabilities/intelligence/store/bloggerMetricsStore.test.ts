import { describe, expect, it } from 'vitest'

import { createBloggerMetricsRetentionTarget, createBloggerMetricsStore } from './bloggerMetricsStore'

const POSTED = '2026-12-25T06:00:00.000Z'

function observation(observedAt: string, views: number | undefined, extra: Partial<{ likes: number; quotes: number }> = {}) {
  return {
    postKey: 'x-post:100', postId: '100', handle: 'EmberCN',
    url: 'https://x.com/EmberCN/status/100', postedAt: POSTED,
    observedAt, source: 'media' as const,
    counts: { ...(views === undefined ? {} : { views }), ...extra }
  }
}

describe('bloggerMetricsStore', () => {
  it('records a sample + latest within 0–6h, keeps real 0, and omits missing counts', () => {
    const store = createBloggerMetricsStore(':memory:')
    expect(store.recordObservation(observation('2026-12-25T06:10:00.000Z', 0, { quotes: 0 })))
      .toEqual({ sample: true, latest: true })
    const latest = store.latestByPostKeys(['x-post:100']).get('x-post:100')
    expect(latest).toMatchObject({
      postKey: 'x-post:100', postId: '100', handle: 'EmberCN',
      postedAt: POSTED, observedAt: '2026-12-25T06:10:00.000Z', source: 'media',
      counts: { views: 0, quotes: 0 }
    })
    expect(store.samplesForPost('x-post:100')).toEqual([{
      observedAt: '2026-12-25T06:10:00.000Z', source: 'media', counts: { views: 0, quotes: 0 }
    }])
  })

  it('6h exact still samples; 6h+1ms updates latest only; all counts absent writes nothing', () => {
    const store = createBloggerMetricsStore(':memory:')
    expect(store.recordObservation(observation('2026-12-25T12:00:00.000Z', 10))).toEqual({ sample: true, latest: true })
    expect(store.recordObservation(observation('2026-12-25T12:00:00.001Z', 11))).toEqual({ sample: false, latest: true })
    expect(store.samplesForPost('x-post:100').map((sample) => sample.counts.views)).toEqual([10])
    expect(store.latestByPostKeys(['x-post:100']).get('x-post:100')?.counts.views).toBe(11)
    expect(store.recordObservation(observation('2026-12-25T12:05:00.000Z', undefined, {})))
      .toEqual({ sample: false, latest: false })
    expect(store.latestByPostKeys(['x-post:100']).get('x-post:100')?.observedAt).toBe('2026-12-25T12:00:00.001Z')
  })

  it('dedupes same-round post key+observedAt, keeps different rounds, and ignores older latest writes', () => {
    const store = createBloggerMetricsStore(':memory:')
    expect(store.recordObservation(observation('2026-12-25T06:10:00.000Z', 10)).sample).toBe(true)
    expect(store.recordObservation(observation('2026-12-25T06:10:00.000Z', 12)).sample).toBe(false)
    expect(store.recordObservation(observation('2026-12-25T06:20:00.000Z', 20)).sample).toBe(true)
    expect(store.recordObservation(observation('2026-12-25T06:05:00.000Z', 5))).toEqual({ sample: true, latest: false })
    expect(store.samplesForPost('x-post:100').map((sample) => [sample.observedAt, sample.counts.views])).toEqual([
      ['2026-12-25T06:05:00.000Z', 5],
      ['2026-12-25T06:10:00.000Z', 10],
      ['2026-12-25T06:20:00.000Z', 20]
    ])
    expect(store.latestByPostKeys(['x-post:100']).get('x-post:100')?.counts.views).toBe(20)
  })

  it('rotation candidates: only 0–6h posted window, observed before this round, oldest first', () => {
    const store = createBloggerMetricsStore(':memory:')
    store.recordObservation({
      ...observation('2026-12-25T06:10:00.000Z', 10), postKey: 'x-post:old', postId: 'old', postedAt: '2026-12-24T20:00:00.000Z'
    })
    store.recordObservation({
      ...observation('2026-12-25T06:10:00.000Z', 10), postKey: 'x-post:b', postId: 'b'
    })
    store.recordObservation({
      ...observation('2026-12-25T06:20:00.000Z', 10), postKey: 'x-post:a', postId: 'a'
    })
    store.recordObservation({
      ...observation('2026-12-25T06:30:00.000Z', 10), postKey: 'x-post:seen', postId: 'seen'
    })
    const selected = store.rotationCandidates({
      postedFromIso: '2026-12-25T00:00:00.000Z',
      postedToIso: '2026-12-25T06:30:00.000Z',
      beforeObservedAt: '2026-12-25T06:30:00.000Z'
    })
    expect(selected.map((row) => row.postId)).toEqual(['b', 'a'])
  })

  it('retention target prunes samples/latest after 14d and ledger after 30d; drop deletion is narrow', () => {
    const store = createBloggerMetricsStore(':memory:')
    store.recordObservation({ ...observation('2026-12-01T06:10:00.000Z', 10), postedAt: '2026-12-01T06:00:00.000Z' })
    store.recordObservation(observation('2026-12-25T06:10:00.000Z', 20))
    store.recordObservation({ ...observation('2026-12-25T06:10:00.000Z', 5), postKey: 'x-post:200', postId: '200' })
    const target = createBloggerMetricsRetentionTarget(store)
    const result = target.retention({ atMs: Date.parse('2026-12-25T07:00:00.000Z'), cutoffs: {} as never })
    expect(result.deleted).toBeGreaterThanOrEqual(1)
    expect(store.latestByPostKeys(['x-post:100']).get('x-post:100')?.observedAt).toBe('2026-12-25T06:10:00.000Z')
    expect(store.deletePostMetrics('x-post:100')).toEqual({ samples: 1, latest: 1 })
    expect(store.latestByPostKeys(['x-post:100']).has('x-post:100')).toBe(false)
    expect(store.latestByPostKeys(['x-post:200']).has('x-post:200')).toBe(true)
  })
})
