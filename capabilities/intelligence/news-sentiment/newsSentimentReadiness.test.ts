import { describe, expect, it } from 'vitest'

import { summarizeNewsSentimentReadiness } from './newsSentimentReadiness'

const row = (sourceId: string, productionState: string, latestSuccessAt?: string) => ({ sourceId, productionState, ...(latestSuccessAt ? { latestSuccessAt } : {}) })

describe('news sentiment source readiness', () => {
  it('counts disabled sources as off even when their state is otherwise unknown', () => {
    const readiness = summarizeNewsSentimentReadiness([
      row('sec-rss', 'disabled'), row('coindesk-rss', 'disabled'),
      row('binance-announcements', 'disabled'), row('binance-square-news', 'disabled'), row('okx-latest-announcements', 'disabled'),
      row('federal-reserve-rss', 'disabled'), row('cftc-rss', 'disabled'), row('x-articles', 'disabled'), row('blockbeats-newsflash', 'disabled')
    ])
    // 2026-11-28 起舆情源是七个（币安广场新闻流接进舆情）；2026-12-23 加入 X 长文后是八个。
    expect(readiness).toMatchObject({ total: 9, enabledCount: 0, failedCount: 0, neverRanCount: 0 })
    expect(readiness.failedSourceIds).toEqual([])
    expect(readiness.lastSuccessAt).toBeUndefined()
  })

  it('separates a failed collection from one that has never run', () => {
    const readiness = summarizeNewsSentimentReadiness([
      row('sec-rss', 'pending'), row('coindesk-rss', 'failed', '2026-10-01T00:00:00.000Z'),
      row('binance-announcements', 'fresh', '2026-10-31T20:00:00.000Z'), row('binance-square-news', 'disabled'),
      row('okx-latest-announcements', 'disabled'),
      row('federal-reserve-rss', 'disabled'), row('cftc-rss', 'disabled'), row('x-articles', 'disabled'), row('blockbeats-newsflash', 'disabled')
    ])
    expect(readiness).toMatchObject({ total: 9, enabledCount: 3, failedCount: 1, neverRanCount: 1 })
    expect(readiness.failedSourceIds).toEqual(['coindesk-rss'])
    expect(readiness.neverRanSourceIds).toEqual(['sec-rss'])
    // The newest success among the enabled sources, not the first one in registry order.
    expect(readiness.lastSuccessAt).toBe('2026-10-31T20:00:00.000Z')
  })

  it('treats a source with a past success as stale rather than never-run', () => {
    const readiness = summarizeNewsSentimentReadiness([
      row('sec-rss', 'stale', '2026-10-20T00:00:00.000Z'), row('coindesk-rss', 'stale', '2026-10-21T00:00:00.000Z'),
      row('binance-announcements', 'stale', '2026-10-22T00:00:00.000Z'), row('binance-square-news', 'stale', '2026-10-22T00:00:00.000Z'),
      row('okx-latest-announcements', 'stale', '2026-10-23T00:00:00.000Z'),
      row('federal-reserve-rss', 'stale', '2026-10-18T00:00:00.000Z'), row('cftc-rss', 'stale', '2026-10-19T00:00:00.000Z'),
      row('x-articles', 'stale', '2026-10-22T00:00:00.000Z'), row('blockbeats-newsflash', 'stale', '2026-10-22T00:00:00.000Z')
    ])
    expect(readiness).toMatchObject({ enabledCount: 9, failedCount: 0, neverRanCount: 0 })
    expect(readiness.lastSuccessAt).toBe('2026-10-23T00:00:00.000Z')
  })

  it('takes the slowest enabled cycle, ignoring disabled and manual sources', () => {
    // The card's age threshold is three cycles of the slowest source that actually feeds it.
    const readiness = summarizeNewsSentimentReadiness([
      { sourceId: 'sec-rss', productionState: 'fresh', collectionIntervalMs: 15 * 60_000 },
      { sourceId: 'coindesk-rss', productionState: 'fresh', collectionIntervalMs: 15 * 60_000 },
      { sourceId: 'binance-announcements', productionState: 'fresh', collectionIntervalMs: 30 * 60_000 },
      { sourceId: 'binance-square-news', productionState: 'fresh', collectionIntervalMs: 15 * 60_000 },
      { sourceId: 'okx-latest-announcements', productionState: 'disabled', collectionIntervalMs: 6 * 60 * 60_000 },
      { sourceId: 'federal-reserve-rss', productionState: 'fresh' },
      { sourceId: 'cftc-rss', productionState: 'fresh' },
      { sourceId: 'x-articles', productionState: 'fresh' },
      { sourceId: 'blockbeats-newsflash', productionState: 'fresh', collectionIntervalMs: 10 * 60_000 }
    ])
    expect(readiness.maxCollectionIntervalMs).toBe(30 * 60_000)
    // 抽屉的来源筛选项要列出「开着的源」，所以这份摘要得带上它们（disable 的那个不在里面）。
    expect(readiness.enabledSourceIds).toEqual([
      'sec-rss', 'coindesk-rss', 'binance-announcements', 'binance-square-news', 'federal-reserve-rss', 'cftc-rss', 'x-articles', 'blockbeats-newsflash'
    ])
    expect(summarizeNewsSentimentReadiness([
      { sourceId: 'sec-rss', productionState: 'fresh' }
    ]).maxCollectionIntervalMs).toBeUndefined()
  })

  it('ignores coverage rows for sources outside the sentiment list', () => {
    const readiness = summarizeNewsSentimentReadiness([
      row('fred-rates-liquidity', 'failed'), row('sec-rss', 'fresh', '2026-10-31T00:00:00.000Z')
    ])
    expect(readiness.enabledCount).toBe(1)
    expect(readiness.failedCount).toBe(0)
  })
})
