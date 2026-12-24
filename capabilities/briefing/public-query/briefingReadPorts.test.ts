import { afterEach, describe, expect, it } from 'vitest'

import {
  briefingReadPorts,
  configureBriefingReadPorts,
  configureBriefingRuntime,
  currentBriefMarketBackfill,
  installBriefMarketBackfill,
  setBriefMarketBackfill
} from '@capabilities/briefing'

afterEach(() => {
  configureBriefingRuntime(undefined)
  setBriefMarketBackfill(undefined)
})

describe('briefingReadPorts', () => {
  it('exposes installBriefBackfill as the same installer market-watch used to receive from product wiring', () => {
    expect(briefingReadPorts.installBriefBackfill).toBe(installBriefMarketBackfill)
    expect(typeof briefingReadPorts.installBriefBackfill).toBe('function')
  })

  it('installBriefBackfill installs the brief bar backfill from the cross-asset store and client', () => {
    setBriefMarketBackfill(undefined)
    expect(currentBriefMarketBackfill()).toBeUndefined()
    const store = { revision: 0, queryAt: () => [], append: () => undefined }
    briefingReadPorts.installBriefBackfill(store as never, {} as never)
    const installed = currentBriefMarketBackfill()
    expect(installed).toBeDefined()
    expect(typeof installed?.hasBar).toBe('function')
    expect(typeof installed?.collect).toBe('function')
    expect(typeof installed?.append).toBe('function')
    // The store's own query is what answers "already stored?" (no fabricated bar).
    expect(installed?.hasBar({ asset: 'btc', atMs: 0, asOfMs: 0 })).toBe(false)
  })
})

describe('briefingReadPorts.queryDailyBriefingListedNewsIds', () => {
  const NOW = '2026-12-25T00:00:00.000Z'

  it('读口未接：返回 unavailable，不冒充 none', async () => {
    configureBriefingReadPorts({ now: () => NOW })
    await expect(briefingReadPorts.queryDailyBriefingListedNewsIds({ date: '2026-12-25' })).resolves.toEqual({
      state: 'unavailable',
      date: '2026-12-25',
      reason: 'briefing-listed-news-read-port-unavailable',
      readAt: NOW
    })
  })

  it('已接的查询结果原样透出（available / none）', async () => {
    const available = {
      state: 'available' as const,
      date: '2026-12-25',
      editionCount: 2,
      itemIds: ['n1', 'n2'],
      readAt: '2026-12-25T01:00:00.000Z'
    }
    configureBriefingReadPorts({ listedNewsQuery: async () => available, now: () => NOW })
    await expect(briefingReadPorts.queryDailyBriefingListedNewsIds({ date: '2026-12-25' })).resolves.toEqual(available)

    const none = { state: 'none' as const, date: '2026-12-25', readAt: '2026-12-25T01:00:00.000Z' }
    configureBriefingReadPorts({ listedNewsQuery: async () => none, now: () => NOW })
    await expect(briefingReadPorts.queryDailyBriefingListedNewsIds({ date: '2026-12-25' })).resolves.toEqual(none)
  })

  it('查询抛错 / 形状不符 / 日期对不上都归 unavailable', async () => {
    configureBriefingReadPorts({
      listedNewsQuery: async () => { throw new Error('boom') },
      now: () => NOW
    })
    await expect(briefingReadPorts.queryDailyBriefingListedNewsIds({ date: '2026-12-25' })).resolves.toEqual({
      state: 'unavailable', date: '2026-12-25', reason: 'read-failed', readAt: NOW
    })

    configureBriefingReadPorts({
      listedNewsQuery: async () => ({ state: 'available', date: '2026-12-25' } as never),
      now: () => NOW
    })
    await expect(briefingReadPorts.queryDailyBriefingListedNewsIds({ date: '2026-12-25' })).resolves.toEqual({
      state: 'unavailable', date: '2026-12-25', reason: 'shape-mismatch', readAt: NOW
    })

    configureBriefingReadPorts({
      listedNewsQuery: async () => ({ state: 'none', date: '2026-12-24', readAt: NOW }),
      now: () => NOW
    })
    await expect(briefingReadPorts.queryDailyBriefingListedNewsIds({ date: '2026-12-25' })).resolves.toEqual({
      state: 'unavailable', date: '2026-12-25', reason: 'shape-mismatch', readAt: NOW
    })
  })
})
