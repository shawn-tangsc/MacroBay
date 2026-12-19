import { describe, expect, it, vi } from 'vitest'
import type { ClosedBar, StoredSymbol } from '@capabilities/market-watch'
import { createCrossAssetSnapshotQuery } from '@capabilities/market-watch/browser'

const now = Date.parse('2026-09-14T12:00:00.000Z')
const histories = (symbol: StoredSymbol): readonly ClosedBar[] => Array.from({ length: 289 }, (_, index) => ({
  symbol, barOpenMs: now - (289 - index) * 300_000, barEndMs: now - (288 - index) * 300_000,
  open: '100', high: '110', low: '90', close: String(100 + index / 100), volume: '1'
}))
/**
 * A store with no licensed-index history, which is the world this file already described: the index
 * row is answered by the tokenised proxy and its live quote reaches the snapshot. The real leg's own
 * cases live in `crossAssetSnapshotQuery.index.test.ts`.
 */
// 读腿的入参是真实的那个形状：拿掉 fromMs/toMs 会让「窗口边界」在类型上消失，
// 用例里再读 `input.toMs` 就红——那是测试自己把数字吞掉了，不是被测代码的问题。
const binanceOnly = (input: { symbol: StoredSymbol; fromMs: number; toMs: number; asOfMs: number }): readonly ClosedBar[] =>
  input.symbol === 'USTEC' ? [] : histories(input.symbol).filter(bar => bar.barEndMs <= input.asOfMs)
const setup = () => {
  let clock = now
  let revision = 1
  const queryAt = vi.fn(binanceOnly)
  const live = vi.fn(() => ({ state: 'live' as const, quotes: { index: { state: 'live' as const, price: '103', tradedAtMs: now, receivedAtMs: now },
    btc: { state: 'missing' as const }, eth: { state: 'missing' as const } } }))
  const query = createCrossAssetSnapshotQuery({ now: () => clock, store: { get revision() { return revision }, queryAt }, live })
  return { query, queryAt, live, setNow: (value: number) => { clock = value }, bumpRevision: () => { revision++ } }
}

describe('cross-asset bounded snapshot query', () => {
  it('projects admitted tick precision without exposing metadata or guessing missing precision', () => {
    const { query, live } = setup()
    live.mockReturnValue({ state: 'live', priceDecimals: { index: 2, btc: 1, eth: 2 }, quotes: {
      index: { state: 'live', price: '103.10000', tradedAtMs: now, receivedAtMs: now },
      btc: { state: 'missing' }, eth: { state: 'missing' }
    } } as never)
    expect(query.query({ range: '1h' }).quotes?.index).toMatchObject({ price: '103.10' })
    expect(query.query({ range: '1h' })).not.toHaveProperty('priceDecimals')
  })

  it('projects a current unclosed tail from a fresh trade without changing closed curves or metrics', () => {
    const { query, setNow, live } = setup()
    setNow(now + 1000)
    live.mockReturnValue({ state: 'live', quotes: { index: { state: 'live', price: '103', tradedAtMs: now + 1000, receivedAtMs: now + 1000 }, btc: { state: 'missing' }, eth: { state: 'missing' } } })
    const current = query.query({ range: '1h' })
    const closed = query.query({ range: '1h', asOf: new Date(now).toISOString() })
    expect(current.forming?.index).toEqual({ at: new Date(now + 1000).toISOString(), returnPercent: expect.closeTo(100 * (103 / 102.76 - 1)) })
    expect(current.forming?.btc).toBeNull()
    expect(current.curves).toEqual(closed.curves)
    expect(current.closedReturns).toEqual(closed.closedReturns)
    expect(closed).not.toHaveProperty('forming')
    expect(query.query({ range: '7d' }).forming).toEqual({ index: null, btc: null, eth: null })
    setNow(now + 16_001)
    expect(query.query({ range: '1h' }).forming?.index).toBeNull()
  })

  it('expires missing endpoints after 90 seconds without rebuilding cached closed analysis', () => {
    let clock = now
    const read = vi.fn(input => input.symbol === 'USTEC' ? [] : histories(input.symbol).slice(0, -1))
    const query = createCrossAssetSnapshotQuery({ now: () => clock, store: { revision: 1, queryAt: read },
      live: () => ({ state: 'stale', quotes: { index: { state: 'missing' }, btc: { state: 'missing' }, eth: { state: 'missing' } } }) })
    expect(query.query({ range: '1h' }).correlations.indexBtc).toMatchObject({ reason: 'missing' })
    clock += 90_001
    expect(query.query({ range: '1h' }).correlations.indexBtc).toMatchObject({ reason: 'stale' })
    expect(read).toHaveBeenCalledTimes(12)
  })

  it('answers a past window with the newest known version when the caller asks for latest knowledge', () => {
    /**
     * The store is bitemporal: by default a read answers with the version observed at or before the
     * requested instant. Here the last hour was backfilled after the instant being asked about (a poll
     * that missed the window, or a restart), so an `as-of` read loses the window's right end while
     * `latest` keeps it. Same window, same anchor — only the version cutoff differs.
     */
    const bars = (symbol: StoredSymbol): readonly ClosedBar[] => Array.from({ length: 313 }, (_, index) => ({
      symbol, barOpenMs: now - (313 - index) * 300_000, barEndMs: now - (312 - index) * 300_000,
      open: '100', high: '110', low: '90', close: String(100 + index / 100), volume: '1'
    }))
    const read = vi.fn((input: { symbol: StoredSymbol; fromMs: number; toMs: number; asOfMs: number }): readonly ClosedBar[] =>
      input.symbol === 'USTEC' ? []
        : bars(input.symbol).filter(bar => input.asOfMs >= now || bar.barEndMs <= now - 4_200_000))
    const query = createCrossAssetSnapshotQuery({ now: () => now, store: { revision: 1, queryAt: read },
      live: () => ({ state: 'live' as const, quotes: { index: { state: 'missing' as const }, btc: { state: 'missing' as const }, eth: { state: 'missing' as const } } }) })
    const asOf = new Date(now - 3_600_000).toISOString()
    const known = query.query({ range: '24h', asOf })
    expect(query.query({ range: '24h', asOf, knowledge: 'as-of' })).toEqual(known)
    const latest = query.query({ range: '24h', asOf, knowledge: 'latest' })
    expect(latest.analysisEnd).toEqual(known.analysisEnd)
    expect(known.curves.btc.at(-1)?.returnPercent).toBeNull()
    expect(latest.curves.btc.at(-1)?.returnPercent).toBeTypeOf('number')
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ asOfMs: now }))
  })

  it('does not accept dependency quote payloads with nonfinite values or private fields', () => {
    const { query, live } = setup()
    live.mockReturnValue({ state: 'live', quotes: { index: { state: 'live', price: 'Infinity', tradedAtMs: now, receivedAtMs: now },
      btc: { state: 'missing' }, eth: { state: 'missing' } } })
    expect(() => query.query({ range: '1h' })).toThrow('snapshot-unavailable')
  })
  it('isolates historical results from current quotes and connection health', () => {
    const { query, live } = setup()
    const snapshot = query.query({ range: '1h', asOf: new Date(now).toISOString() })
    expect(snapshot).toMatchObject({ schemaVersion: 1, mode: 'historical', range: '1h', analysisEnd: new Date(now).toISOString() })
    expect(snapshot).not.toHaveProperty('sourceState')
    expect(snapshot).not.toHaveProperty('quotes')
    expect(snapshot).not.toHaveProperty('forming')
    expect(live).not.toHaveBeenCalled()
    expect(snapshot.curves.index).toHaveLength(13)
  })

  it('caches closed analysis across ticks, invalidates by store revision or 5m boundary, and returns safe copies', () => {
    const { query, queryAt, setNow, bumpRevision } = setup()
    const first = query.query({ range: '24h' })
    expect(first.mode).toBe('current')
    expect(queryAt).toHaveBeenCalledTimes(12)
    first.curves.index.length = 0
    setNow(now + 1000)
    expect(query.query({ range: '24h' }).curves.index).toHaveLength(289)
    expect(queryAt).toHaveBeenCalledTimes(12)
    bumpRevision()
    query.query({ range: '24h' })
    expect(queryAt).toHaveBeenCalledTimes(24)
    setNow(now + 300_000)
    query.query({ range: '24h' })
    expect(queryAt).toHaveBeenCalledTimes(36)
  })

  it('bounds store windows, validates inputs before touching dependencies, and never caches historical asOf', () => {
    const { query, queryAt, live } = setup()
    expect(() => query.query({ range: '1h', url: 'forbidden' } as never)).toThrow('invalid-query')
    expect(queryAt).not.toHaveBeenCalled()
    expect(live).not.toHaveBeenCalled()
    const input = { range: '7d' as const, asOf: new Date(now).toISOString() }
    query.query(input); query.query(input)
    expect(queryAt).toHaveBeenCalledTimes(24)
    // No single read may exceed the store's own cap; the 7d horizon is tiled by several of them.
    for (const [request] of queryAt.mock.calls) expect(request.toMs - request.fromMs).toBeLessThan(2017 * 300_000)
  })
})
