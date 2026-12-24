import { describe, expect, it, vi } from 'vitest'

import type { NewsSentimentRecord } from '../schema/newsSentiment'
import { requeueUnjudgedNews } from './newsSentimentRequeue'

const NOW = '2026-12-25T02:00:00.000Z'

function record(itemId: string): NewsSentimentRecord {
  return {
    itemId, sourceId: 'binance-square-news', publishedAt: '2026-12-25T01:00:00.000Z', scoredAt: '2026-12-25T01:01:00.000Z',
    polarity: 'neutral', confidence: 0, symbols: [], reasonCode: 'other', engine: 'model', caveats: [],
    promptVersion: 'news-admission-v1'
  } as unknown as NewsSentimentRecord
}

describe('requeueUnjudgedNews：窗口内补判（不本地重评）', () => {
  it('requeues fresh admission rows without terminal/succeeded dispatch and counts them; skips legacy terminal rows', async () => {
    const records: Record<string, NewsSentimentRecord> = { 'item-fresh': record('item-fresh'), 'item-legacy': record('item-legacy') }
    const dispatches: Record<string, { state: string }> = { 'item-legacy': { state: 'terminal' }, 'item-fresh': { state: 'pending' } }
    const trigger = vi.fn(async (_record: NewsSentimentRecord) => ({ state: 'queued' }))
    const result = await requeueUnjudgedNews({
      store: {
        listAdmissionItemIds: () => ['item-fresh', 'item-legacy'],
        getLatestSentiment: (itemId) => records[itemId],
        getDispatch: (itemId) => dispatches[itemId] as never
      },
      now: () => NOW,
      windowMs: 3 * 60 * 60 * 1000,
      trigger
    })
    expect(result).toEqual({ queued: true, considered: 2, queuedCount: 1, skipped: 1 })
    expect(trigger).toHaveBeenCalledTimes(1)
    expect(trigger.mock.calls[0]![0].itemId).toBe('item-fresh')
  })

  it('returns zero counts when there are no candidates (no fake "rescored" report)', async () => {
    const trigger = vi.fn(async () => ({ state: 'queued' }))
    const result = await requeueUnjudgedNews({
      store: { listAdmissionItemIds: () => [], getLatestSentiment: () => undefined, getDispatch: () => undefined },
      now: () => NOW,
      windowMs: 3 * 60 * 60 * 1000,
      trigger
    })
    expect(result).toEqual({ queued: true, considered: 0, queuedCount: 0, skipped: 0 })
    expect(trigger).not.toHaveBeenCalled()
  })

  it('does not count disabled outcomes as queued', async () => {
    const result = await requeueUnjudgedNews({
      store: {
        listAdmissionItemIds: () => ['item-a'],
        getLatestSentiment: () => record('item-a'),
        getDispatch: () => undefined
      },
      now: () => NOW,
      windowMs: 3 * 60 * 60 * 1000,
      trigger: async () => ({ state: 'disabled' })
    })
    expect(result).toEqual({ queued: true, considered: 1, queuedCount: 0, skipped: 1 })
  })
})
