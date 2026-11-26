import { describe, expect, it } from 'vitest'

import {
  createInMemoryMetricDeviationAnalysisStorage,
  createMetricDeviationAnalysisStore,
  metricDeviationAnalysisKey
} from './metricDeviationAnalysisStore'

const row = {
  metricKey: 'US.CORE_PCE.SA.YOY',
  period: '2026-10',
  direction: 'above' as const,
  createdAt: '2026-11-27T00:00:00.000Z'
}

describe('metricDeviationAnalysisStore', () => {
  it('keys on metric, period and direction — a flipped revision is a different row', () => {
    const above = metricDeviationAnalysisKey(row)
    const below = metricDeviationAnalysisKey({ ...row, direction: 'below' })
    expect(above).not.toBe(below)
    expect(metricDeviationAnalysisKey({ ...row })).toBe(above)
  })

  it('refuses to build a key from an empty part instead of collapsing it', () => {
    expect(() => metricDeviationAnalysisKey({ ...row, period: '  ' })).toThrow(/empty-part/)
  })

  it('returns the stored row for the same key and keeps directions apart', () => {
    const store = createMetricDeviationAnalysisStore(createInMemoryMetricDeviationAnalysisStorage())
    store.put({
      key: metricDeviationAnalysisKey(row), metricKey: row.metricKey, period: row.period, direction: 'above',
      state: 'analysed', analysis: { summary: 's', rates: 'r', riskAssets: 'a' },
      createdAt: row.createdAt, updatedAt: row.createdAt
    })

    expect(store.get(row)?.state).toBe('analysed')
    expect(store.get({ ...row, direction: 'below' })).toBeUndefined()
  })

  it('overwrites the same key instead of stacking rows (one 期次 one row)', () => {
    const store = createMetricDeviationAnalysisStore(createInMemoryMetricDeviationAnalysisStorage())
    const key = metricDeviationAnalysisKey(row)
    store.put({ key, ...row, state: 'fact-only', failureReason: 'timeout', createdAt: row.createdAt, updatedAt: row.createdAt })
    store.put({
      key, ...row, state: 'analysed', analysis: { summary: 's', rates: 'r', riskAssets: 'a' },
      createdAt: row.createdAt, updatedAt: '2026-11-27T01:00:00.000Z'
    })

    expect(store.list()).toHaveLength(1)
    expect(store.list()[0]?.state).toBe('analysed')
  })

  it('persists through the storage port so a restart reads the same conclusion', () => {
    const storage = createInMemoryMetricDeviationAnalysisStorage()
    const first = createMetricDeviationAnalysisStore(storage)
    const key = metricDeviationAnalysisKey(row)
    first.put({ key, ...row, state: 'fact-only', failureReason: 'shape-invalid', createdAt: row.createdAt, updatedAt: row.createdAt })

    const second = createMetricDeviationAnalysisStore(storage)
    expect(second.get(row)?.failureReason).toBe('shape-invalid')
  })
})
