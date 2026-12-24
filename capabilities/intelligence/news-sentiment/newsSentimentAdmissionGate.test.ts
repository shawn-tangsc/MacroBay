import { describe, expect, it } from 'vitest'

import { newsSentimentAdmissionGate, NEWS_SENTIMENT_ADMISSION_WINDOW_MS } from './newsSentimentAdmissionGate'

const NOW = '2026-12-25T02:00:00.000Z'

describe('新闻准入闸（r57 P0）', () => {
  it('admits a fresh new item inside the 3h window with no terminal/succeeded dispatch', () => {
    expect(newsSentimentAdmissionGate({
      item: { itemId: 'item-a', publishedAt: '2026-12-25T00:30:00.000Z' },
      now: NOW,
      dispatchOf: () => undefined
    })).toEqual({ admitted: true })
    expect(NEWS_SENTIMENT_ADMISSION_WINDOW_MS).toBe(3 * 60 * 60 * 1000)
  })

  it('skips stale items (3-day-old Square news) and never writes a placeholder/dispatch', () => {
    expect(newsSentimentAdmissionGate({
      item: { itemId: 'item-old', publishedAt: '2026-12-22T02:00:00.000Z' },
      now: NOW,
      dispatchOf: () => undefined
    })).toEqual({ admitted: false, reason: 'sentiment-stale' })
  })

  it('skips terminal or succeeded dispatch rows as duplicate (legacy 2115 never re-admitted)', () => {
    expect(newsSentimentAdmissionGate({
      item: { itemId: 'item-legacy', publishedAt: '2026-12-25T00:30:00.000Z' },
      now: NOW,
      dispatchOf: () => ({ state: 'terminal' })
    })).toEqual({ admitted: false, reason: 'duplicate' })
    expect(newsSentimentAdmissionGate({
      item: { itemId: 'item-done', publishedAt: '2026-12-25T00:30:00.000Z' },
      now: NOW,
      dispatchOf: () => ({ state: 'succeeded' })
    })).toEqual({ admitted: false, reason: 'duplicate' })
  })

  it('skips items with an invalid/missing publishedAt instead of guessing a time', () => {
    expect(newsSentimentAdmissionGate({
      item: { itemId: 'item-bad', publishedAt: 'not-a-time' },
      now: NOW,
      dispatchOf: () => undefined
    })).toEqual({ admitted: false, reason: 'sentiment-invalid-time' })
    expect(newsSentimentAdmissionGate({
      item: { itemId: 'item-missing' },
      now: NOW,
      dispatchOf: () => undefined
    })).toEqual({ admitted: false, reason: 'sentiment-invalid-time' })
  })
})
